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
:func:`visible_role`, :func:`member_scope`), not in the routers: platform admins see
everything. Other users see only the organizations they belong to and those
organizations' own roles, and only the projects (and project roles) where they hold a
role or hold the organization's Admin role. Anything hidden is reported as not found.
"""

from __future__ import annotations

import itertools
import uuid
from dataclasses import dataclass, field as dataclass_field
from typing import Any, Callable, Optional, Sequence

from sqlalchemy import ColumnElement, Select, delete, exists, func, select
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
    ProjectGroupRole,
    ProjectUserRole,
    Resource,
    Role,
    RolePermission,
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
    """The organization, project, role, user or membership doesn't exist (or isn't visible)."""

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
MEMBER_IN_USE = "Remove the member's group memberships, organization roles and project roles first"
REQUIRED_NOT_CLEARABLE = "name and oidc_provider_id can't be cleared"
PROJECT_NOT_FOUND = "Project not found"
PROJECT_NAME_TAKEN = "Another project in this organization already has this name"
DEEPLYNX_PROJECT_TAKEN = "Another project already uses this DeepLynx project id"
PROJECT_NAME_NOT_CLEARABLE = "name can't be cleared"
ROLE_NOT_FOUND = "Role not found"
ROLE_NAME_TAKEN = "Another role in this organization or project already has this name"
ROLE_NAME_NOT_CLEARABLE = "name can't be cleared"
ROLE_IN_USE = "Revoke the role's grants first"
ROLE_PERMISSIONS_CHANGED = "The role's permissions changed during this request; send it again"
UNKNOWN_PERMISSION = "permission_ids names a permission that isn't in the catalog"
NOT_AN_ORG_ROLE = "The role isn't one of this organization's own roles"
NOT_A_PROJECT_ROLE = "The role belongs neither to this project nor to its organization"
ADMIN_NOT_A_PROJECT_GRANT = "The Admin role is granted on the organization, not in a project"
NOT_AN_ORG_MEMBER = "The user isn't a member of the project's organization"
ADMIN_NAME_RESERVED = "Admin is a reserved role name"
ADMIN_ROLE_NOT_RENAMABLE = "The Admin role can't be renamed"
ADMIN_ROLE_NOT_DELETABLE = "The Admin role can't be deleted"
ADMIN_ROLE_PERMISSIONS_FIXED = "The Admin role has every permission, so its permissions can't be changed"

ADMIN_ROLE_NAME = "Admin"
"""The name of each organization's Admin role, which grants everything in the
organization and its projects (enforced by PPLT-489). The role is recognized by this
name until a flag replaces it, so the name is reserved: see :func:`is_admin_name`."""

ADMIN_ROLE_DESCRIPTION = "Every permission in this organization and all of its projects."

_ADMIN_NAME_SPELLINGS = frozenset(
    "".join(letters) for letters in itertools.product(*((c.lower(), c.upper()) for c in ADMIN_ROLE_NAME))
)
"""Every ASCII upper- and lowercase spelling of the Admin name ("admin", "ADMIN",
"aDmIn" and so on: 32 in all). Both Admin checks compare against this list rather than
lowercasing, because lowercasing depends on the database's locale: Postgres can lower
the Turkish "İ" to a plain "i" where Python doesn't, so the two checks would disagree on
a name like "ADMİN"."""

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
# A role's name is unique within its scope through two partial unique indexes, one per
# scope column (migration f7ffdabd4851)
_ROLE_CONFLICTS = {
    ("uq_roles_org_name", "roles.organization_id, roles.name"): ROLE_NAME_TAKEN,
    ("uq_roles_project_name", "roles.project_id, roles.name"): ROLE_NAME_TAKEN,
}
# The grant tables' primary keys are unnamed in the models, so they have Postgres's
# default names. A concurrent grant of the same role to the same user hits them.
_ORG_GRANT_PK = (
    "organization_user_roles_pkey",
    "organization_user_roles.role_id, organization_user_roles.organization_users_organization_id",
)
_PROJECT_GRANT_PK = ("project_user_roles_pkey", "project_user_roles.project_id, project_user_roles.user_id")
_ROLE_PERMISSION_UNIQUE = (
    "uq_role_permissions_role_permission",
    "role_permissions.role_id, role_permissions.permission_id",
)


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
    # Every organization has its Admin role from the start, in the same transaction, so
    # none exists without one
    db.add(Role(organization_id=org.id, name=ADMIN_ROLE_NAME, description=ADMIN_ROLE_DESCRIPTION))
    await db.flush()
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
    """True while a group membership, an org role or a role in one of the organization's
    projects still depends on the membership.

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
    # Project roles reference users, not the membership (design note 2), so nothing in
    # the database stops removing a member who still holds one. Refused here, so a
    # removed member can't keep access to the organization's projects.
    has_project_role = exists().where(
        ProjectUserRole.user_id == user_id,
        ProjectUserRole.project_id.in_(select(Project.id).where(Project.organization_id == org_id)),
    )
    return bool(await db.scalar(select(in_group | has_role | has_project_role)))


async def _lock_membership(
    db: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID, *, shared: bool
) -> Optional[OrganizationUser]:
    """The membership, with its row locked until the transaction ends: shared for a
    grant, which needs the membership to stay, and exclusive for its removal.

    A grant and a removal of the same membership then run one after the other. The
    removal's in-use check can't pass while a grant it hasn't seen is being written,
    and a grant can't land for a member who was removed meanwhile. SQLite has no row
    locks and ignores this.
    """
    stmt = (
        select(OrganizationUser)
        .where(OrganizationUser.organization_id == org_id, OrganizationUser.user_id == user_id)
        .with_for_update(read=shared)
        .execution_options(populate_existing=True)
    )
    return await db.scalar(stmt)


async def remove_member(db: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID) -> None:
    await get_organization(db, org_id)
    membership = await _lock_membership(db, org_id, user_id, shared=False)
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


def _is_admin_role_clause() -> ColumnElement[bool]:
    """SQL for :func:`is_admin_role`: an organization's own role with the reserved name,
    ignoring case and surrounding spaces, by the same rule as :func:`is_admin_name`."""
    return (
        Role.organization_id.is_not(None)
        & Role.project_id.is_(None)
        & func.trim(Role.name).in_(sorted(_ADMIN_NAME_SPELLINGS))
    )


async def holds_org_admin(db: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID) -> bool:
    """Whether *user_id* holds the organization's Admin role there."""
    stmt = select(
        exists()
        .where(
            OrganizationUserRole.organization_users_organization_id == org_id,
            OrganizationUserRole.organization_users_user_id == user_id,
            OrganizationUserRole.role_id == Role.id,
            Role.organization_id == org_id,
        )
        .where(_is_admin_role_clause())
    )
    return bool(await db.scalar(stmt))


async def _holds_project_role(db: AsyncSession, project_id: uuid.UUID, user_id: uuid.UUID) -> bool:
    stmt = select(exists().where(ProjectUserRole.project_id == project_id, ProjectUserRole.user_id == user_id))
    return bool(await db.scalar(stmt))


async def visible_project(db: AsyncSession, project_id: uuid.UUID, caller: Caller) -> Project:
    """The project, if *caller* is a platform admin, holds the Admin role of the
    project's organization, or holds a role in the project.

    Only roles granted to the user directly count. Roles held through a group
    (``project_group_roles``) don't yet: nothing can create groups or group grants, and
    the group grants work (PPLT-692) adds them here, in :func:`list_projects` and in
    :func:`list_project_members`.

    Belonging to the organization isn't enough: a project's work is for the people
    granted a role in it. The organization comes from the project's own row, not from
    the request, so a project is reachable by its id alone and can't be read through
    another organization's path. Raises :class:`NotFound` with the same message whether
    the project doesn't exist or the caller can't see it.
    """
    project = await get_project(db, project_id)
    scope = await member_scope(db, caller)
    if scope is ALL:
        return project
    if await _holds_project_role(db, project_id, scope) or await holds_org_admin(db, project.organization_id, scope):
        return project
    raise NotFound(PROJECT_NOT_FOUND)


async def list_projects(db: AsyncSession, org_id: uuid.UUID, *, member_id: Optional[uuid.UUID]) -> Sequence[Project]:
    """The organization's projects that *member_id* can see, sorted by name: all of
    them for a platform admin (:data:`ALL`) or a holder of the organization's Admin
    role, otherwise those where the user holds a role. The caller's access to the
    organization itself is checked by the router, with :func:`visible_organization`."""
    await get_organization(db, org_id)
    stmt = select(Project).where(Project.organization_id == org_id).order_by(Project.name, Project.id)
    if member_id is not ALL and not await holds_org_admin(db, org_id, member_id):
        stmt = stmt.where(
            Project.id.in_(select(ProjectUserRole.project_id).where(ProjectUserRole.user_id == member_id))
        )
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


PermissionRow = tuple[Permission, Resource, Action]


def _permission_rows() -> Select[Permission, Resource, Action]:
    """Permissions joined to their resource and action, sorted by resource name, then
    action name."""
    return (
        select(Permission, Resource, Action)
        .join(Resource, Permission.resource_id == Resource.id)
        .join(Action, Permission.action_id == Action.id)
        .order_by(Resource.name, Action.name)
    )


async def list_permissions(db: AsyncSession) -> Sequence[PermissionRow]:
    """Every grantable permission with its resource and action, sorted by resource
    name, then action name. One query, however large the catalog."""
    rows = await db.execute(_permission_rows())
    return [(permission, resource, action) for permission, resource, action in rows.all()]


# --------------------------------------------------------------------------- #
# Roles
# --------------------------------------------------------------------------- #
#
# A role is scoped to an organization or to a project: exactly one of its scope
# columns is set, from the URL it's created at, and it can't change. Visibility
# follows the scope: a role is visible to whoever can see its organization or project.


def lock_role_statement(role_id: uuid.UUID) -> Select[Role]:
    """The query that loads a role and locks its row until the transaction ends.

    A request that replaces a role's permission set, or deletes the role, takes this
    lock first, so two such requests on the same role run one after the other.
    Without it, two replacements of the same role under Postgres READ COMMITTED could
    merge: the second request's ``DELETE`` waits for the first to commit, then skips
    the rows the first one inserted, so the role ends up with both sets. SQLite has no
    row locks and ignores ``FOR UPDATE``. ``populate_existing`` refreshes a role already
    loaded in the session with the locked row's values.
    """
    return select(Role).where(Role.id == role_id).with_for_update().execution_options(populate_existing=True)


async def _lock_role(db: AsyncSession, role_id: uuid.UUID) -> Role:
    role = await db.scalar(lock_role_statement(role_id))
    if role is None:
        raise NotFound(ROLE_NOT_FOUND)
    return role


def is_admin_name(name: str) -> bool:
    """Whether *name* is the reserved Admin name, ignoring case and surrounding spaces,
    so "admin" and " ADMIN " can't be created beside it.

    The rule is exactly the SQL one in :func:`_is_admin_role_clause`: only spaces are
    trimmed, and the rest must be one of the ASCII spellings in
    :data:`_ADMIN_NAME_SPELLINGS`, so the two checks agree on every database and
    locale. Names from the API have all surrounding whitespace stripped already
    (``app.api_types.Name``).
    """
    return name.strip(" ") in _ADMIN_NAME_SPELLINGS


def is_admin_role(role: Role) -> bool:
    """Whether *role* is its organization's Admin role. Only the organization's own
    roles qualify; a project role can't take the name."""
    return role.organization_id is not None and role.project_id is None and is_admin_name(role.name)


async def get_role(db: AsyncSession, role_id: uuid.UUID) -> Role:
    role = await db.get(Role, role_id)
    if role is None:
        raise NotFound(ROLE_NOT_FOUND)
    return role


async def visible_role(db: AsyncSession, role_id: uuid.UUID, caller: Caller) -> Role:
    """The role, if *caller* can see its organization or project.

    Raises :class:`NotFound` with the same message whether the role doesn't exist or
    the caller can't see its scope, so its id can't be probed.
    """
    role = await get_role(db, role_id)
    try:
        if role.project_id is not None:
            await visible_project(db, role.project_id, caller)
        elif role.organization_id is not None:
            await visible_organization(db, role.organization_id, caller)
        elif not is_platform_admin(caller):
            # No scope: only rows written outside these routes. Admins only.
            raise NotFound(ROLE_NOT_FOUND)
    except NotFound:
        raise NotFound(ROLE_NOT_FOUND) from None
    return role


async def list_organization_roles(db: AsyncSession, org_id: uuid.UUID) -> Sequence[Role]:
    """The organization's own roles, sorted by name. Roles of its projects aren't
    included. The caller's access is checked by the router."""
    await get_organization(db, org_id)
    stmt = select(Role).where(Role.organization_id == org_id, Role.project_id.is_(None)).order_by(Role.name, Role.id)
    return (await db.scalars(stmt)).all()


async def list_project_roles(db: AsyncSession, project_id: uuid.UUID) -> Sequence[Role]:
    """The project's roles, sorted by name. The caller's access is checked by the
    router."""
    await get_project(db, project_id)
    stmt = select(Role).where(Role.project_id == project_id).order_by(Role.name, Role.id)
    return (await db.scalars(stmt)).all()


async def _role_name_taken(db: AsyncSession, role: Role, name: str, *, exclude: Optional[uuid.UUID] = None) -> bool:
    """Whether another role in *role*'s scope already has *name*."""
    stmt = select(Role.id).where(Role.name == name)
    if role.project_id is not None:
        stmt = stmt.where(Role.project_id == role.project_id)
    else:
        stmt = stmt.where(Role.organization_id == role.organization_id, Role.project_id.is_(None))
    if exclude is not None:
        stmt = stmt.where(Role.id != exclude)
    return await db.scalar(stmt) is not None


async def _create_role(db: AsyncSession, role: Role) -> Role:
    if is_admin_name(role.name):
        raise Invalid(ADMIN_NAME_RESERVED)
    if await _role_name_taken(db, role, role.name):
        raise Conflict(ROLE_NAME_TAKEN)
    await _write_or_conflict(db, _ROLE_CONFLICTS, lambda: db.add(role))
    await db.refresh(role)
    return role


async def create_organization_role(
    db: AsyncSession, org_id: uuid.UUID, *, name: str, description: Optional[str] = None
) -> Role:
    await get_organization(db, org_id)
    return await _create_role(db, Role(organization_id=org_id, name=name, description=description))


async def create_project_role(
    db: AsyncSession, project_id: uuid.UUID, *, name: str, description: Optional[str] = None
) -> Role:
    await get_project(db, project_id)
    return await _create_role(db, Role(project_id=project_id, name=name, description=description))


async def update_role(db: AsyncSession, role_id: uuid.UUID, changes: dict[str, Any]) -> Role:
    """Apply a partial update. ``changes`` holds only the fields the caller sent.

    ``description`` can be cleared with ``null``; ``name`` can't, because its column is
    NOT NULL. A role's scope is fixed at creation; the update model has no scope
    fields, so it can't change here.
    """
    if "name" in changes and changes["name"] is None:
        raise Invalid(ROLE_NAME_NOT_CLEARABLE)
    role = await get_role(db, role_id)
    if "name" in changes and changes["name"] != role.name:
        if is_admin_role(role):
            raise Conflict(ADMIN_ROLE_NOT_RENAMABLE)
        if is_admin_name(changes["name"]):
            raise Invalid(ADMIN_NAME_RESERVED)
    if "name" in changes and await _role_name_taken(db, role, changes["name"], exclude=role_id):
        raise Conflict(ROLE_NAME_TAKEN)

    def _apply() -> None:
        for field, value in changes.items():
            setattr(role, field, value)

    await _write_or_conflict(db, _ROLE_CONFLICTS, _apply)
    await db.refresh(role)
    return role


async def _role_in_use(db: AsyncSession, role_id: uuid.UUID) -> bool:
    """True while any user or group holds the role, in an organization or a project."""
    held = (
        exists().where(OrganizationUserRole.role_id == role_id)
        | exists().where(ProjectUserRole.role_id == role_id)
        | exists().where(ProjectGroupRole.role_id == role_id)
    )
    return bool(await db.scalar(select(held)))


async def delete_role(db: AsyncSession, role_id: uuid.UUID) -> None:
    """Delete the role and its permission set.

    Refused while anyone holds the role: no ``ON DELETE`` rules are set on the grant
    tables (design note 5), so revoke the grants first. The role's own
    ``role_permissions`` rows belong to it, so they're deleted with it. The role is
    locked first (:func:`lock_role_statement`), so a concurrent replacement of its
    permission set finishes first, or finds the role gone.
    """
    role = await _lock_role(db, role_id)
    if is_admin_role(role):
        raise Conflict(ADMIN_ROLE_NOT_DELETABLE)
    if await _role_in_use(db, role_id):
        raise Conflict(ROLE_IN_USE)
    # As in remove_member: a grant added after the pre-check would make the delete
    # violate its foreign key. Inside a SAVEPOINT that race is a 409, not a 500.
    try:
        async with db.begin_nested():
            await db.execute(delete(RolePermission).where(RolePermission.role_id == role_id))
            await db.delete(role)
            await db.flush()
    except IntegrityError as exc:
        if _is_foreign_key_violation(exc):
            raise Conflict(ROLE_IN_USE) from None
        raise


async def list_role_permissions(db: AsyncSession, role_id: uuid.UUID) -> Sequence[PermissionRow]:
    """The role's permissions with their resources and actions, in the catalog's
    order. The Admin role has every permission, so it answers with the whole catalog.
    The caller's access is checked by the router."""
    if is_admin_role(await get_role(db, role_id)):
        return await list_permissions(db)
    stmt = (
        _permission_rows()
        .join(RolePermission, RolePermission.permission_id == Permission.id)
        .where(RolePermission.role_id == role_id)
    )
    rows = await db.execute(stmt)
    return [(permission, resource, action) for permission, resource, action in rows.all()]


async def set_role_permissions(
    db: AsyncSession, role_id: uuid.UUID, permission_ids: Sequence[uuid.UUID]
) -> Sequence[PermissionRow]:
    """Replace the role's whole permission set with *permission_ids*.

    Every id must name a permission in the catalog, or nothing changes and
    :class:`Invalid` is raised. Repeated ids count once. An empty list leaves the role
    with no permissions. The Admin role's set is fixed: it has every permission.

    The role is locked first (:func:`lock_role_statement`), so concurrent replacements
    of the same role run one after the other and the last one's set wins.
    """
    if is_admin_role(await _lock_role(db, role_id)):
        raise Conflict(ADMIN_ROLE_PERMISSIONS_FIXED)
    wanted = set(permission_ids)
    if wanted:
        known = set((await db.scalars(select(Permission.id).where(Permission.id.in_(wanted)))).all())
        if known != wanted:
            raise Invalid(UNKNOWN_PERMISSION)
    # A backstop: with the role locked, two replacements can't both insert the same
    # permission. If that ever happens anyway (a path that skipped the lock, or a
    # database without row locks), the unique constraint stops the second insert, and
    # inside a SAVEPOINT that's a 409 the client can retry, not a 500.
    try:
        async with db.begin_nested():
            await db.execute(delete(RolePermission).where(RolePermission.role_id == role_id))
            db.add_all(RolePermission(role_id=role_id, permission_id=permission_id) for permission_id in wanted)
            await db.flush()
    except IntegrityError as exc:
        if _violates(exc, *_ROLE_PERMISSION_UNIQUE):
            raise Conflict(ROLE_PERMISSIONS_CHANGED) from None
        raise
    return await list_role_permissions(db, role_id)


# --------------------------------------------------------------------------- #
# Role grants
# --------------------------------------------------------------------------- #
#
# A grant's path is its table's key, so a grant has no id of its own. PUT and DELETE
# are idempotent: granting a role the user holds, or revoking one they don't, changes
# nothing. A role works where it's granted: an organization grant covers the
# organization's own actions, and a project grant covers that project. A role defined
# on the organization can be granted in any of its projects; the Admin role can't,
# because it already covers every project.


async def _role_for_grant(db: AsyncSession, role_id: uuid.UUID) -> Role:
    """The role, with a shared lock on its row until the transaction ends, so it can't
    be deleted (:func:`delete_role` takes an exclusive lock) while a grant of it is
    written."""
    stmt = select(Role).where(Role.id == role_id).with_for_update(read=True).execution_options(populate_existing=True)
    role = await db.scalar(stmt)
    if role is None:
        raise NotFound(ROLE_NOT_FOUND)
    return role


async def _insert_grant(db: AsyncSession, row: OrganizationUserRole | ProjectUserRole, pk: tuple[str, str]) -> None:
    """Insert *row* inside a SAVEPOINT. A concurrent request that granted the same role
    first breaks the primary key; the grant then exists, which is what was asked, so
    that's success rather than a conflict."""
    try:
        async with db.begin_nested():
            db.add(row)
            await db.flush()
    except IntegrityError as exc:
        if not _violates(exc, *pk):
            raise


async def grant_organization_role(db: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID, role_id: uuid.UUID) -> None:
    """Grant *role_id* to the member *user_id* in the organization. The role must be one
    of the organization's own roles."""
    await get_organization(db, org_id)
    if await _lock_membership(db, org_id, user_id, shared=True) is None:
        raise NotFound(MEMBER_NOT_FOUND)
    role = await _role_for_grant(db, role_id)
    if role.organization_id != org_id or role.project_id is not None:
        raise Invalid(NOT_AN_ORG_ROLE)
    key = (role_id, org_id, user_id)
    if await db.get(OrganizationUserRole, key) is not None:
        return
    await _insert_grant(
        db,
        OrganizationUserRole(
            role_id=role_id, organization_users_organization_id=org_id, organization_users_user_id=user_id
        ),
        _ORG_GRANT_PK,
    )


async def revoke_organization_role(db: AsyncSession, org_id: uuid.UUID, user_id: uuid.UUID, role_id: uuid.UUID) -> None:
    """Revoke *role_id* from the member *user_id* in the organization. Revoking a role
    the member doesn't hold changes nothing."""
    await get_organization(db, org_id)
    if not await is_member(db, org_id, user_id):
        raise NotFound(MEMBER_NOT_FOUND)
    await get_role(db, role_id)
    await db.execute(
        delete(OrganizationUserRole).where(
            OrganizationUserRole.role_id == role_id,
            OrganizationUserRole.organization_users_organization_id == org_id,
            OrganizationUserRole.organization_users_user_id == user_id,
        )
    )


async def grant_project_role(db: AsyncSession, project_id: uuid.UUID, user_id: uuid.UUID, role_id: uuid.UUID) -> None:
    """Grant *role_id* to *user_id* in the project. The user must be a member of the
    project's organization, and the role must be the project's own or one of its
    organization's roles other than Admin."""
    project = await get_project(db, project_id)
    if await db.get(User, user_id) is None:
        raise NotFound(USER_NOT_FOUND)
    if await _lock_membership(db, project.organization_id, user_id, shared=True) is None:
        raise Invalid(NOT_AN_ORG_MEMBER)
    role = await _role_for_grant(db, role_id)
    if is_admin_role(role):
        raise Invalid(ADMIN_NOT_A_PROJECT_GRANT)
    own_role = role.project_id == project_id
    org_role = role.organization_id == project.organization_id and role.project_id is None
    if not (own_role or org_role):
        raise Invalid(NOT_A_PROJECT_ROLE)
    if await db.get(ProjectUserRole, (project_id, user_id, role_id)) is not None:
        return
    await _insert_grant(db, ProjectUserRole(project_id=project_id, user_id=user_id, role_id=role_id), _PROJECT_GRANT_PK)


async def revoke_project_role(db: AsyncSession, project_id: uuid.UUID, user_id: uuid.UUID, role_id: uuid.UUID) -> None:
    """Revoke *role_id* from *user_id* in the project. Revoking a role the user doesn't
    hold there changes nothing."""
    await get_project(db, project_id)
    if await db.get(User, user_id) is None:
        raise NotFound(USER_NOT_FOUND)
    await get_role(db, role_id)
    await db.execute(
        delete(ProjectUserRole).where(
            ProjectUserRole.project_id == project_id,
            ProjectUserRole.user_id == user_id,
            ProjectUserRole.role_id == role_id,
        )
    )


async def organization_roles_by_member(db: AsyncSession, org_id: uuid.UUID) -> dict[uuid.UUID, list[Role]]:
    """Each member's roles in the organization, sorted by name, keyed by user id. One
    query for the whole organization."""
    stmt = (
        select(OrganizationUserRole.organization_users_user_id, Role)
        .join(Role, Role.id == OrganizationUserRole.role_id)
        .where(OrganizationUserRole.organization_users_organization_id == org_id)
        .order_by(Role.name, Role.id)
    )
    by_member: dict[uuid.UUID, list[Role]] = {}
    for user_id, role in (await db.execute(stmt)).all():
        by_member.setdefault(user_id, []).append(role)
    return by_member


async def list_project_members(db: AsyncSession, project_id: uuid.UUID) -> list[tuple[User, list[Role]]]:
    """The users holding a role in the project, sorted by username, each with their roles
    there sorted by name. One query. The caller's access to the project is checked by
    the router."""
    await get_project(db, project_id)
    stmt = (
        select(User, Role)
        .join(ProjectUserRole, ProjectUserRole.user_id == User.id)
        .join(Role, Role.id == ProjectUserRole.role_id)
        .where(ProjectUserRole.project_id == project_id)
        .order_by(User.username, User.id, Role.name, Role.id)
    )
    members: list[tuple[User, list[Role]]] = []
    for user, role in (await db.execute(stmt)).all():
        if members and members[-1][0].id == user.id:
            members[-1][1].append(role)
        else:
            members.append((user, [role]))
    return members


# --------------------------------------------------------------------------- #
# The caller's memberships and grants (GET /api/auth/me)
# --------------------------------------------------------------------------- #


@dataclass
class GrantedRole:
    """A role the user holds, with the permissions it grants, as (resource, action)
    names in the catalog's order. The Admin role lists the whole catalog."""

    role: Role
    permissions: list[tuple[str, str]]


@dataclass
class ProjectMembership:
    project: Project
    roles: list[GrantedRole]


@dataclass
class OrganizationMembership:
    organization: Organization
    is_admin: bool
    roles: list[GrantedRole] = dataclass_field(default_factory=list)
    projects: list[ProjectMembership] = dataclass_field(default_factory=list)


async def memberships(db: AsyncSession, username: str) -> list[OrganizationMembership]:
    """The organizations *username* belongs to, each with the roles they hold there and
    the projects where they hold a role, sorted by name throughout.

    Only grants made to the user directly count; roles held through a group are added
    with group grants (PPLT-692). A user with no active ``users`` row (deleted or
    deactivated since sign-in) gets an empty list, as everywhere else in this module.
    A project grant in an organization the user no longer belongs to can't arise
    through the routes (:func:`remove_member` refuses), and is left out.

    A fixed number of queries, however many organizations, projects and roles the user
    has: memberships, organization grants, project grants, the roles' permissions, and
    the catalog when the user holds an Admin role.
    """
    user_id = await user_id_for_username(db, username)
    if user_id is None:
        return []

    org_rows = await db.scalars(
        select(Organization)
        .join(OrganizationUser, OrganizationUser.organization_id == Organization.id)
        .where(OrganizationUser.user_id == user_id)
        .order_by(Organization.name, Organization.id)
    )
    by_org = {org.id: OrganizationMembership(organization=org, is_admin=False) for org in org_rows.all()}
    if not by_org:
        return []

    org_grants = (
        await db.execute(
            select(OrganizationUserRole.organization_users_organization_id, Role)
            .join(Role, Role.id == OrganizationUserRole.role_id)
            .where(OrganizationUserRole.organization_users_user_id == user_id)
            .order_by(Role.name, Role.id)
        )
    ).all()
    project_grants = (
        await db.execute(
            select(Project, Role)
            .join(ProjectUserRole, ProjectUserRole.project_id == Project.id)
            .join(Role, Role.id == ProjectUserRole.role_id)
            .where(ProjectUserRole.user_id == user_id)
            .order_by(Project.name, Project.id, Role.name, Role.id)
        )
    ).all()

    roles = [role for _, role in org_grants] + [role for _, role in project_grants]
    ordinary_ids = {role.id for role in roles if not is_admin_role(role)}
    permissions: dict[uuid.UUID, list[tuple[str, str]]] = {role_id: [] for role_id in ordinary_ids}
    if ordinary_ids:
        rows = await db.execute(
            select(RolePermission.role_id, Resource.name, Action.name)
            .join(Permission, Permission.id == RolePermission.permission_id)
            .join(Resource, Resource.id == Permission.resource_id)
            .join(Action, Action.id == Permission.action_id)
            .where(RolePermission.role_id.in_(ordinary_ids))
            .order_by(Resource.name, Action.name)
        )
        for role_id, resource, action in rows.all():
            permissions[role_id].append((resource, action))
    if any(is_admin_role(role) for role in roles):
        catalog = [(resource.name, action.name) for _, resource, action in await list_permissions(db)]
    else:
        catalog = []

    def granted(role: Role) -> GrantedRole:
        return GrantedRole(role=role, permissions=catalog if is_admin_role(role) else permissions[role.id])

    for org_id, role in org_grants:
        # An org grant's foreign key is the membership itself, so its organization is
        # always one of the user's
        membership = by_org[org_id]
        membership.roles.append(granted(role))
        membership.is_admin = membership.is_admin or is_admin_role(role)
    for project, role in project_grants:
        in_org = by_org.get(project.organization_id)
        if in_org is None:
            continue
        if not in_org.projects or in_org.projects[-1].project.id != project.id:
            in_org.projects.append(ProjectMembership(project=project, roles=[]))
        in_org.projects[-1].roles.append(granted(role))
    return list(by_org.values())
