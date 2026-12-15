# This file is part of Prometheus
# https://inl.gov/super-intelligence/prometheus/
#
# Copyright 2026 Battelle Energy Alliance, LLC
# All rights reserved, see NOTICE.txt for full restrictions
# https://github.com/idaholab/prometheus_core/blob/main/NOTICE.txt
#
# Licensed under the MIT License, please see LICENSE for details
# https://github.com/idaholab/prometheus_core/blob/main/LICENSE
#
# SPDX-License-Identifier: MIT

"""Reads and writes for the organization, project and RBAC tables.

The routers in ``app/routers/organizations.py`` (and the project, role and grant routers that
follow it) stay thin: they check the caller, call one function here and shape the
response. Keeping the queries here gives the authorization work in PPLT-489 one place
to resolve memberships from, instead of copying them out of route handlers.

Every function takes the request's ``AsyncSession`` and leaves committing to
:func:`app.db.get_db_session`. A write that can hit a unique constraint flushes inside
a SAVEPOINT (:func:`_write_or_conflict`), so the violation surfaces here as a
:class:`Conflict` and undoes only that write, not the rest of the request.

Errors are domain exceptions (:class:`NotFound`, :class:`Conflict`, :class:`Invalid`)
rather than ``HTTPException``, so this module has no FastAPI dependency. Each carries
its HTTP status, and the handler that ``app.main`` registers for :class:`RbacError`
turns any of them into a ``{"detail": ...}`` response, so routers just call these
functions and let the errors propagate.

Visibility rules also live here (:func:`visible_organization`, :func:`visible_project`,
:func:`member_scope`), not in the routers: platform admins see everything, other users
see only the organizations they belong to and those organizations' projects, and
anything hidden is reported as not found.
"""

from __future__ import annotations

import uuid
from typing import Any, Callable, Optional, Sequence

from sqlalchemy import exists, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import (
    Action,
    GroupUser,
    OidcProvider,
    Organization,
    OrganizationUser,
    OrganizationUserRole,
    Permission,
    Project,
    Resource,
    User,
)
from app.security import User as Caller, is_platform_admin


class RbacError(Exception):
    """Base class: ``detail`` is the message shown to the API caller, and
    ``status_code`` is the HTTP status the API answers with."""

    status_code: int = 400

    def __init__(self, detail: str) -> None:
        super().__init__(detail)
        self.detail = detail


class NotFound(RbacError):
    """The organization, project, user or membership doesn't exist (or isn't visible)."""

    status_code = 404


class Conflict(RbacError):
    """The write would break a uniqueness rule or orphan a reference."""

    status_code = 409


class Invalid(RbacError):
    """The request names something that can't be used, such as an unknown provider."""

    status_code = 422


ORG_NOT_FOUND = "Organization not found"
USER_NOT_FOUND = "User not found"
MEMBER_NOT_FOUND = "User is not a member of this organization"
ALREADY_MEMBER = "User is already a member of this organization"
DEEPLYNX_ORG_TAKEN = "Another organization already uses this DeepLynx organization id"
UNKNOWN_PROVIDER = "oidc_provider_id does not name an OIDC provider"
MEMBER_IN_USE = "Remove the member's group memberships and organization roles first"
REQUIRED_NOT_CLEARABLE = "name and oidc_provider_id can't be cleared"
PROJECT_NOT_FOUND = "Project not found"
PROJECT_NAME_TAKEN = "Another project in this organization already has this name"
DEEPLYNX_PROJECT_TAKEN = "Another project already uses this DeepLynx project id"
PROJECT_NAME_NOT_CLEARABLE = "name can't be cleared"

# Organization fields whose columns are NOT NULL, so a partial update can't clear them
_REQUIRED_ORG_FIELDS = ("name", "oidc_provider_id")

# The unique constraints a write can race on: (name on Postgres, columns as SQLite reports
# them). The membership primary key is unnamed in the model, so it has Postgres's default
# name for a table's primary key, "<table>_pkey".
_DEEPLYNX_ORG_UNIQUE = ("uq_organizations_deeplynx_organization_id", "organizations.deeplynx_organization_id")
_MEMBERSHIP_PK = ("organization_users_pkey", "organization_users.user_id, organization_users.organization_id")
_PROJECT_NAME_UNIQUE = ("uq_projects_organization_name", "projects.organization_id, projects.name")
_DEEPLYNX_PROJECT_UNIQUE = ("uq_projects_deeplynx_project_id", "projects.deeplynx_project_id")
_PROJECT_CONFLICTS = {
    _PROJECT_NAME_UNIQUE: PROJECT_NAME_TAKEN,
    _DEEPLYNX_PROJECT_UNIQUE: DEEPLYNX_PROJECT_TAKEN,
}


# --------------------------------------------------------------------------- #
# Users
# --------------------------------------------------------------------------- #


async def user_id_for_username(db: AsyncSession, username: str) -> Optional[uuid.UUID]:
    """The ``users.id`` behind a session's ``sub`` claim (the username), if that user
    exists and is active.

    ``is_active`` is checked only at sign-in, so a user deactivated since then still
    holds a valid session until it expires. Returning ``None`` here makes that session
    see no organizations and no members, instead of keeping its access for the rest of
    the token's lifetime.
    """
    return await db.scalar(select(User.id).where(User.username == username, User.is_active.is_(True)))


# --------------------------------------------------------------------------- #
# Visibility
# --------------------------------------------------------------------------- #

ALL = None
"""What :func:`member_scope` returns for a platform admin: no membership filter."""

_NOBODY = uuid.UUID(int=0)


async def member_scope(db: AsyncSession, caller: Caller) -> Optional[uuid.UUID]:
    """The user id to filter list queries by, or :data:`ALL` for a platform admin.

    A session whose username has no active ``users`` row (deleted or deactivated since
    sign-in) gets an id that matches no membership, so its lists come back empty and
    every organization reads as not found.
    """
    if is_platform_admin(caller):
        return ALL
    return await user_id_for_username(db, caller.identifier) or _NOBODY


async def visible_organization(db: AsyncSession, org_id: uuid.UUID, caller: Caller) -> Organization:
    """The organization, if *caller* is a platform admin or one of its members.

    Raises :class:`NotFound` with the same message whether the organization doesn't
    exist or the caller can't see it, so its id can't be probed.
    """
    org = await get_organization(db, org_id)
    scope = await member_scope(db, caller)
    if scope is not ALL and not await is_member(db, org_id, scope):
        raise NotFound(ORG_NOT_FOUND)
    return org


# --------------------------------------------------------------------------- #
# Organizations
# --------------------------------------------------------------------------- #


async def list_organizations(db: AsyncSession, *, member_id: Optional[uuid.UUID]) -> Sequence[Organization]:
    """Organizations sorted by name. With ``member_id``, only the ones that user belongs to."""
    stmt = select(Organization).order_by(Organization.name, Organization.id)
    if member_id is not None:
        stmt = stmt.join(OrganizationUser, OrganizationUser.organization_id == Organization.id).where(
            OrganizationUser.user_id == member_id
        )
    return (await db.scalars(stmt)).all()


async def get_organization(db: AsyncSession, org_id: uuid.UUID) -> Organization:
    org = await db.get(Organization, org_id)
    if org is None:
        raise NotFound(ORG_NOT_FOUND)
    return org


async def is_member(db: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID) -> bool:
    return await db.get(OrganizationUser, (user_id, org_id)) is not None


async def _check_provider(db: AsyncSession, provider_id: uuid.UUID) -> None:
    if await db.get(OidcProvider, provider_id) is None:
        raise Invalid(UNKNOWN_PROVIDER)


def _violates(exc: IntegrityError, constraint: str, columns: str) -> bool:
    """Whether *exc* is a violation of *constraint*.

    On Postgres, asyncpg names the constraint; SQLAlchemy raises its own error from the
    asyncpg one, so the name is on ``exc.orig`` or its ``__cause__``. SQLite names only
    the columns ("UNIQUE constraint failed: organizations.deeplynx_organization_id"),
    so the tests' engine is matched on *columns* instead.
    """
    orig = exc.orig
    for err in (orig, getattr(orig, "__cause__", None)):
        name = getattr(err, "constraint_name", None)
        if name:
            return bool(name == constraint)
    return columns in str(orig)


def _is_foreign_key_violation(exc: IntegrityError) -> bool:
    """Whether *exc* is a foreign-key violation: SQLSTATE 23503 on Postgres (on the
    asyncpg error, which is the cause of SQLAlchemy's), "FOREIGN KEY constraint failed"
    on SQLite."""
    orig = exc.orig
    for err in (orig, getattr(orig, "__cause__", None)):
        code = getattr(err, "sqlstate", None) or getattr(err, "pgcode", None)
        if code:
            return bool(code == "23503")
    return "FOREIGN KEY constraint failed" in str(orig)


async def _write_or_conflict(
    db: AsyncSession, conflicts: dict[tuple[str, str], str], apply: Callable[[], None]
) -> None:
    """Run *apply* and flush, inside a SAVEPOINT; a violation of one of *conflicts*
    becomes :class:`Conflict` with that constraint's message.

    *conflicts* maps each constraint the write can race on, as (name on Postgres, columns
    as SQLite reports them), to the message for its 409. A write with two unique
    constraints, such as a project's name and its DeepLynx id, lists both.

    *apply* makes the change: ``db.add(row)`` for a new row, or setting attributes for an
    update. It must run inside the SAVEPOINT. ``begin_nested()`` first flushes whatever
    is already pending, so a change made before it would be written outside the
    SAVEPOINT, and its violation would break the whole request's transaction rather
    than undo just this write.

    The pre-checks in the callers give the clear message in the common case. This
    catches the race where two requests both pass a pre-check before either commits.
    Any other integrity error, such as a foreign key to a row deleted meanwhile, is not
    the caller's conflict, so it propagates as a 500 rather than a wrong message.
    """
    try:
        async with db.begin_nested():
            apply()
            await db.flush()
    except IntegrityError as exc:
        for constraint, detail in conflicts.items():
            if _violates(exc, *constraint):
                raise Conflict(detail) from None
        raise


async def _deeplynx_org_taken(db: AsyncSession, deeplynx_id: int, *, exclude: Optional[uuid.UUID] = None) -> bool:
    stmt = select(Organization.id).where(Organization.deeplynx_organization_id == deeplynx_id)
    if exclude is not None:
        stmt = stmt.where(Organization.id != exclude)
    return await db.scalar(stmt) is not None


async def create_organization(
    db: AsyncSession,
    *,
    name: str,
    oidc_provider_id: uuid.UUID,
    description: Optional[str] = None,
    metadata: Optional[dict[str, Any]] = None,
    deeplynx_organization_id: Optional[int] = None,
) -> Organization:
    await _check_provider(db, oidc_provider_id)
    if deeplynx_organization_id is not None and await _deeplynx_org_taken(db, deeplynx_organization_id):
        raise Conflict(DEEPLYNX_ORG_TAKEN)
    org = Organization(
        name=name,
        oidc_provider_id=oidc_provider_id,
        description=description,
        metadata_=metadata,
        deeplynx_organization_id=deeplynx_organization_id,
    )
    await _write_or_conflict(db, {_DEEPLYNX_ORG_UNIQUE: DEEPLYNX_ORG_TAKEN}, lambda: db.add(org))
    await db.refresh(org)
    return org


async def update_organization(db: AsyncSession, org_id: uuid.UUID, changes: dict[str, Any]) -> Organization:
    """Apply a partial update. ``changes`` holds only the fields the caller sent.

    A field sent as ``null`` clears it, except ``name`` and ``oidc_provider_id``: their
    columns are NOT NULL, so clearing one raises :class:`Invalid`.
    """
    if any(field in changes and changes[field] is None for field in _REQUIRED_ORG_FIELDS):
        raise Invalid(REQUIRED_NOT_CLEARABLE)
    org = await get_organization(db, org_id)
    if "oidc_provider_id" in changes:
        await _check_provider(db, changes["oidc_provider_id"])
    deeplynx_id = changes.get("deeplynx_organization_id")
    if deeplynx_id is not None and await _deeplynx_org_taken(db, deeplynx_id, exclude=org_id):
        raise Conflict(DEEPLYNX_ORG_TAKEN)

    def _apply() -> None:
        for field, value in changes.items():
            setattr(org, "metadata_" if field == "metadata" else field, value)

    await _write_or_conflict(db, {_DEEPLYNX_ORG_UNIQUE: DEEPLYNX_ORG_TAKEN}, _apply)
    await db.refresh(org)
    return org


# --------------------------------------------------------------------------- #
# Organization members
# --------------------------------------------------------------------------- #


async def list_members(db: AsyncSession, org_id: uuid.UUID) -> Sequence[tuple[OrganizationUser, User]]:
    """The organization's members with their user rows, sorted by username."""
    await get_organization(db, org_id)
    stmt = (
        select(OrganizationUser, User)
        .join(User, User.id == OrganizationUser.user_id)
        .where(OrganizationUser.organization_id == org_id)
        .order_by(User.username)
    )
    return [(membership, user) for membership, user in (await db.execute(stmt)).all()]


async def add_member(db: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID) -> tuple[OrganizationUser, User]:
    await get_organization(db, org_id)
    user = await db.get(User, user_id)
    if user is None:
        raise NotFound(USER_NOT_FOUND)
    if await is_member(db, org_id, user_id):
        raise Conflict(ALREADY_MEMBER)
    membership = OrganizationUser(user_id=user_id, organization_id=org_id)
    await _write_or_conflict(db, {_MEMBERSHIP_PK: ALREADY_MEMBER}, lambda: db.add(membership))
    await db.refresh(membership)
    return membership, user


async def _member_in_use(db: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID) -> bool:
    """True while a group membership or an org role still references the membership.

    No ``ON DELETE`` rules are set on the composite foreign keys
    (``docs/design/database_schema.md``, design note 5), so removing the membership
    under them would fail on Postgres; refusing first gives a clear 409 instead.
    """
    in_group = exists().where(
        GroupUser.organization_users_organization_id == org_id,
        GroupUser.organization_users_user_id == user_id,
    )
    has_role = exists().where(
        OrganizationUserRole.organization_users_organization_id == org_id,
        OrganizationUserRole.organization_users_user_id == user_id,
    )
    return bool(await db.scalar(select(in_group | has_role)))


async def remove_member(db: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID) -> None:
    await get_organization(db, org_id)
    membership = await db.get(OrganizationUser, (user_id, org_id))
    if membership is None:
        raise NotFound(MEMBER_NOT_FOUND)
    if await _member_in_use(db, org_id, user_id):
        raise Conflict(MEMBER_IN_USE)
    # The pre-check gives the clear 409 in the common case. A group membership or org
    # role added after it would make the delete violate their foreign keys, which have
    # no ON DELETE rule. Inside a SAVEPOINT that race is a 409 too, not a 500, and the
    # request's session stays usable. Deleting this row can't break any other kind of
    # constraint, so only a foreign-key violation is caught.
    try:
        async with db.begin_nested():
            await db.delete(membership)
            await db.flush()
    except IntegrityError as exc:
        if _is_foreign_key_violation(exc):
            raise Conflict(MEMBER_IN_USE) from None
        raise


# --------------------------------------------------------------------------- #
# Projects
# --------------------------------------------------------------------------- #


async def get_project(db: AsyncSession, project_id: uuid.UUID) -> Project:
    project = await db.get(Project, project_id)
    if project is None:
        raise NotFound(PROJECT_NOT_FOUND)
    return project


async def visible_project(db: AsyncSession, project_id: uuid.UUID, caller: Caller) -> Project:
    """The project, if *caller* is a platform admin or a member of the project's
    organization.

    The organization comes from the project's own row, not from the request, so a
    project is reachable by its id alone and can't be read through another
    organization's path. Until role grants exist (PPLT-538), membership of the
    organization is what makes its projects visible. Raises :class:`NotFound` with the
    same message whether the project doesn't exist or the caller can't see it.
    """
    project = await get_project(db, project_id)
    scope = await member_scope(db, caller)
    if scope is not ALL and not await is_member(db, project.organization_id, scope):
        raise NotFound(PROJECT_NOT_FOUND)
    return project


async def list_projects(db: AsyncSession, org_id: uuid.UUID) -> Sequence[Project]:
    """The organization's projects, sorted by name. The caller's access to the
    organization is checked by the router, with :func:`visible_organization`."""
    await get_organization(db, org_id)
    stmt = select(Project).where(Project.organization_id == org_id).order_by(Project.name, Project.id)
    return (await db.scalars(stmt)).all()


async def _project_name_taken(
    db: AsyncSession, org_id: uuid.UUID, name: str, *, exclude: Optional[uuid.UUID] = None
) -> bool:
    stmt = select(Project.id).where(Project.organization_id == org_id, Project.name == name)
    if exclude is not None:
        stmt = stmt.where(Project.id != exclude)
    return await db.scalar(stmt) is not None


async def _deeplynx_project_taken(db: AsyncSession, deeplynx_id: int, *, exclude: Optional[uuid.UUID] = None) -> bool:
    stmt = select(Project.id).where(Project.deeplynx_project_id == deeplynx_id)
    if exclude is not None:
        stmt = stmt.where(Project.id != exclude)
    return await db.scalar(stmt) is not None


async def create_project(
    db: AsyncSession,
    org_id: uuid.UUID,
    *,
    name: str,
    description: Optional[str] = None,
    metadata: Optional[dict[str, Any]] = None,
    deeplynx_project_id: Optional[int] = None,
) -> Project:
    await get_organization(db, org_id)
    if await _project_name_taken(db, org_id, name):
        raise Conflict(PROJECT_NAME_TAKEN)
    if deeplynx_project_id is not None and await _deeplynx_project_taken(db, deeplynx_project_id):
        raise Conflict(DEEPLYNX_PROJECT_TAKEN)
    project = Project(
        organization_id=org_id,
        name=name,
        description=description,
        metadata_=metadata,
        deeplynx_project_id=deeplynx_project_id,
    )
    await _write_or_conflict(db, _PROJECT_CONFLICTS, lambda: db.add(project))
    await db.refresh(project)
    return project


async def update_project(db: AsyncSession, project_id: uuid.UUID, changes: dict[str, Any]) -> Project:
    """Apply a partial update. ``changes`` holds only the fields the caller sent.

    A field sent as ``null`` clears it, except ``name``: its column is NOT NULL, so
    clearing it raises :class:`Invalid`. A project's organization is fixed at creation;
    the update model has no ``organization_id`` field, so it can't change here.
    """
    if "name" in changes and changes["name"] is None:
        raise Invalid(PROJECT_NAME_NOT_CLEARABLE)
    project = await get_project(db, project_id)
    if "name" in changes and await _project_name_taken(
        db, project.organization_id, changes["name"], exclude=project_id
    ):
        raise Conflict(PROJECT_NAME_TAKEN)
    deeplynx_id = changes.get("deeplynx_project_id")
    if deeplynx_id is not None and await _deeplynx_project_taken(db, deeplynx_id, exclude=project_id):
        raise Conflict(DEEPLYNX_PROJECT_TAKEN)

    def _apply() -> None:
        for field, value in changes.items():
            setattr(project, "metadata_" if field == "metadata" else field, value)

    await _write_or_conflict(db, _PROJECT_CONFLICTS, _apply)
    await db.refresh(project)
    return project


# --------------------------------------------------------------------------- #
# Permission catalog
# --------------------------------------------------------------------------- #
#
# Read-only: the catalog is seeded by migrations, because route code names its
# entries (PPLT-489), so an entry added or renamed at runtime would either match no
# route or lock every caller out of one. Roles, which bundle the permissions, are what
# admins change (PPLT-537).


async def list_resources(db: AsyncSession) -> Sequence[Resource]:
    """Every resource in the catalog, sorted by name."""
    return (await db.scalars(select(Resource).order_by(Resource.name))).all()


async def list_actions(db: AsyncSession) -> Sequence[Action]:
    """Every action in the catalog, sorted by name."""
    return (await db.scalars(select(Action).order_by(Action.name))).all()


async def list_permissions(db: AsyncSession) -> Sequence[tuple[Permission, Resource, Action]]:
    """Every grantable permission with its resource and action, sorted by resource
    name, then action name. One query, however large the catalog."""
    rows = await db.execute(
        select(Permission, Resource, Action)
        .join(Resource, Permission.resource_id == Resource.id)
        .join(Action, Permission.action_id == Action.id)
        .order_by(Resource.name, Action.name)
    )
    return [(permission, resource, action) for permission, resource, action in rows.all()]
