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

"""Organizations and their members: ``/api/organizations`` (PPLT-535, part of PPLT-533).

Organizations are the platform's tenants. Each one signs its members in through one
OIDC provider (``organizations.oidc_provider_id``) and holds projects, groups and
org-scoped roles, which later routers add.

The frontend doesn't call these routes yet, so ``frontend/src/lib/api/`` has no client
wrappers or types for them. They're added with the admin UI that uses them (PPLT-39),
rather than ahead of a caller.

Who can do what, until PPLT-489 adds per-organization admins:

* **Reads** are open to members of the organization and to platform admins. An
  organization the caller can't see answers 404, the same as one that doesn't exist,
  so its id can't be probed.
* **Writes** need the platform ``admin`` role (:func:`app.security.require_admin`).

``deeplynx_organization_id`` links an organization to its counterpart in DeepLynx, but
only as a stored number: nothing here calls DeepLynx to check that the organization
exists, create it, or sync renames and archives, and nothing reads the column yet (the
backend and agents still use the deployment-wide ``DEEPLYNX_ORG_ID``). Validating or
provisioning it waits for per-user DeepLynx credentials (``docs/design/deeplynx-user-auth.md``),
so that the check runs as the admin rather than the shared service account. The only
rule enforced today is that two Prometheus organizations can't claim the same id.

The rules, queries and visibility checks live in :mod:`app.services.rbac`. Its errors
(not found, conflict, invalid) carry their HTTP status and propagate to the handler
``app.main`` registers, so the routes here only call the service and shape the
response. The project, role and grant routers follow the same layout.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any, Optional, Sequence

from fastapi import APIRouter, Depends, Path, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api_responses import ADMIN_RESPONSES, AUTH_RESPONSES, Responses, error, unprocessable
from app.api_types import DeepLynxId, Name
from app.db import get_db_session
from app.db.models import Organization, OrganizationUser, Role, User as UserRow
from app.openapi import SESSION_COOKIE, TAG_ORGANIZATIONS
from app.routers.roles import RoleRef, role_ref
from app.security import User, current_user, require_admin
from app.services import rbac

router = APIRouter(
    prefix="/api/organizations",
    tags=[TAG_ORGANIZATIONS],
    responses=AUTH_RESPONSES,
    dependencies=[Depends(SESSION_COOKIE)],
)

OrgId = Annotated[uuid.UUID, Path(description="The organization's id.")]
UserId = Annotated[uuid.UUID, Path(description="The member's user id.")]
RoleId = Annotated[uuid.UUID, Path(description="The role's id.")]

_DEEPLYNX_NOTE = (
    "Stored as given: Prometheus doesn't check that the DeepLynx organization exists, and doesn't keep the two in sync."
)

_ORG_NOT_FOUND: Responses = error(
    status.HTTP_404_NOT_FOUND, "No such organization, or the caller can't see it.", rbac.ORG_NOT_FOUND
)


# --------------------------------------------------------------------------- #
# Models
# --------------------------------------------------------------------------- #


class OrganizationOut(BaseModel):
    """An organization: one tenant of the platform."""

    id: uuid.UUID = Field(description="The organization's id.")
    name: str = Field(description="Display name.")
    description: Optional[str] = Field(default=None, description="Free-text description.")
    oidc_provider_id: uuid.UUID = Field(
        description="Id of the OIDC provider (from `/api/admin/oidc-providers`) that members sign in through."
    )
    metadata: Optional[dict[str, Any]] = Field(default=None, description="Free-form attributes.")
    deeplynx_organization_id: Optional[DeepLynxId] = Field(
        default=None,
        description="The matching organization's numeric id in DeepLynx, if linked. " + _DEEPLYNX_NOTE,
    )
    created_at: datetime = Field(description="When the organization was created.")


class OrganizationList(BaseModel):
    """The organizations the caller can see."""

    organizations: list[OrganizationOut] = Field(description="Sorted by name.")


class OrganizationCreate(BaseModel):
    """A new organization."""

    name: Name = Field(description="Display name.")
    oidc_provider_id: uuid.UUID = Field(description="Id of an existing OIDC provider that members sign in through.")
    description: Optional[str] = Field(default=None, max_length=3000, description="Free-text description.")
    metadata: Optional[dict[str, Any]] = Field(default=None, description="Free-form attributes.")
    deeplynx_organization_id: Optional[DeepLynxId] = Field(
        default=None,
        description="The matching organization's numeric id in DeepLynx. Unique across organizations. "
        + _DEEPLYNX_NOTE,
    )

    model_config = {
        "json_schema_extra": {
            "examples": [{"name": "Reactor Design", "oidc_provider_id": "6f1c1a8e-3f6d-4c1e-9a55-2b7f0c9d4e21"}]
        }
    }


class OrganizationUpdate(BaseModel):
    """A partial update, with JSON Merge Patch (RFC 7396) semantics. Send only the fields
    to change: a field left out of the body is left unchanged, and a field sent as `null`
    is cleared. Don't send every field with `null` for the ones you aren't changing, as
    some generated clients and form serializers do, or those fields are erased."""

    name: Optional[Name] = Field(default=None, description="Display name. Can't be cleared: don't send `null`.")
    oidc_provider_id: Optional[uuid.UUID] = Field(
        default=None, description="Id of an existing OIDC provider. Can't be cleared: don't send `null`."
    )
    description: Optional[str] = Field(
        default=None, max_length=3000, description="Free-text description. `null` clears it."
    )
    metadata: Optional[dict[str, Any]] = Field(
        default=None, description="Free-form attributes; replaces the old value. `null` clears it."
    )
    deeplynx_organization_id: Optional[DeepLynxId] = Field(
        default=None,
        description="The matching organization's numeric id in DeepLynx. `null` clears it. " + _DEEPLYNX_NOTE,
    )

    # The example sends only the changed field, so Swagger's "Try it out" body doesn't
    # start with every field set to null, which would clear them
    model_config = {"json_schema_extra": {"examples": [{"name": "Reactor Design and Safety"}]}}


class MemberOut(BaseModel):
    """A user's membership in an organization."""

    user_id: uuid.UUID = Field(description="The member's user id.")
    username: str = Field(description="The member's username.")
    display_name: Optional[str] = Field(default=None, description="The member's display name, if set.")
    email: Optional[str] = Field(default=None, description="The member's email, if set.")
    joined_at: datetime = Field(description="When the user was added to the organization.")
    roles: list[RoleRef] = Field(
        default_factory=list, description="The organization roles the member holds, sorted by name."
    )


class MemberList(BaseModel):
    """An organization's members."""

    members: list[MemberOut] = Field(description="Sorted by username.")


class MemberAdd(BaseModel):
    """The user to add to the organization."""

    user_id: uuid.UUID = Field(description="Id of an existing user (from `/api/admin/users`).")


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #


def _org_out(org: Organization) -> OrganizationOut:
    return OrganizationOut(
        id=org.id,
        name=org.name,
        description=org.description,
        oidc_provider_id=org.oidc_provider_id,
        metadata=org.metadata_,
        deeplynx_organization_id=org.deeplynx_organization_id,
        created_at=org.created_at,
    )


def _member_out(membership: OrganizationUser, user: UserRow, roles: Sequence[Role] = ()) -> MemberOut:
    return MemberOut(
        user_id=user.id,
        username=user.username,
        display_name=user.display_name,
        email=user.email,
        joined_at=membership.created_at,
        roles=[role_ref(role) for role in roles],
    )


# --------------------------------------------------------------------------- #
# Organizations
# --------------------------------------------------------------------------- #


@router.get("", summary="List organizations", response_model=OrganizationList)
async def list_organizations(
    user: User = Depends(current_user), db: AsyncSession = Depends(get_db_session)
) -> OrganizationList:
    """The organizations the caller belongs to, sorted by name. Platform admins get every organization."""
    orgs = await rbac.list_organizations(db, member_id=await rbac.member_scope(db, user))
    return OrganizationList(organizations=[_org_out(org) for org in orgs])


@router.post(
    "",
    summary="Create an organization",
    response_model=OrganizationOut,
    status_code=status.HTTP_201_CREATED,
    responses={
        **ADMIN_RESPONSES,
        **error(
            status.HTTP_409_CONFLICT,
            "Another organization already uses this DeepLynx organization id.",
            rbac.DEEPLYNX_ORG_TAKEN,
        ),
        **unprocessable("The OIDC provider doesn't exist.", rbac.UNKNOWN_PROVIDER),
    },
    dependencies=[Depends(require_admin)],
)
async def create_organization(
    payload: OrganizationCreate, db: AsyncSession = Depends(get_db_session)
) -> OrganizationOut:
    """Create an organization. Requires the platform `admin` role.

    The organization starts with no members; add them with
    `POST /api/organizations/{org_id}/members`. It also starts with one role, its Admin
    role, meant to grant everything in the organization and its projects; find it in
    `GET /api/organizations/{org_id}/roles` by `is_admin`. Access checks don't read the
    Admin role yet, so every write still needs the platform `admin` role.
    """
    org = await rbac.create_organization(
        db,
        name=payload.name,
        oidc_provider_id=payload.oidc_provider_id,
        description=payload.description,
        metadata=payload.metadata,
        deeplynx_organization_id=payload.deeplynx_organization_id,
    )
    return _org_out(org)


@router.get("/{org_id}", summary="Get an organization", response_model=OrganizationOut, responses=_ORG_NOT_FOUND)
async def get_organization(
    org_id: OrgId, user: User = Depends(current_user), db: AsyncSession = Depends(get_db_session)
) -> OrganizationOut:
    """One organization, for its members and platform admins."""
    return _org_out(await rbac.visible_organization(db, org_id, user))


@router.patch(
    "/{org_id}",
    summary="Update an organization",
    response_model=OrganizationOut,
    responses={
        **ADMIN_RESPONSES,
        **_ORG_NOT_FOUND,
        **error(
            status.HTTP_409_CONFLICT,
            "Another organization already uses this DeepLynx organization id.",
            rbac.DEEPLYNX_ORG_TAKEN,
        ),
        **unprocessable(
            "The OIDC provider doesn't exist, or a required field was sent as `null`.",
            rbac.UNKNOWN_PROVIDER,
            rbac.REQUIRED_NOT_CLEARABLE,
        ),
    },
    dependencies=[Depends(require_admin)],
)
async def update_organization(
    org_id: OrgId, payload: OrganizationUpdate, db: AsyncSession = Depends(get_db_session)
) -> OrganizationOut:
    """Change an organization's fields. Requires the platform `admin` role.

    A partial update with JSON Merge Patch (RFC 7396) semantics: send only the fields to
    change. A field left out of the body is left unchanged. A field sent as `null` is
    cleared, so don't send `null` for fields you aren't changing. `description`,
    `metadata` and `deeplynx_organization_id` can be cleared; `name` and
    `oidc_provider_id` can't, and sending `null` for them is a 422.
    """
    return _org_out(await rbac.update_organization(db, org_id, payload.model_dump(exclude_unset=True)))


# --------------------------------------------------------------------------- #
# Members
# --------------------------------------------------------------------------- #


@router.get(
    "/{org_id}/members", summary="List an organization's members", response_model=MemberList, responses=_ORG_NOT_FOUND
)
async def list_organization_members(
    org_id: OrgId, user: User = Depends(current_user), db: AsyncSession = Depends(get_db_session)
) -> MemberList:
    """The organization's members, sorted by username, each with the organization roles
    they hold. Open to members and platform admins."""
    await rbac.visible_organization(db, org_id, user)
    rows = await rbac.list_members(db, org_id)
    roles = await rbac.organization_roles_by_member(db, org_id)
    return MemberList(
        members=[_member_out(membership, member, roles.get(member.id, [])) for membership, member in rows]
    )


@router.post(
    "/{org_id}/members",
    summary="Add a member to an organization",
    response_model=MemberOut,
    status_code=status.HTTP_201_CREATED,
    responses={
        **ADMIN_RESPONSES,
        **error(
            status.HTTP_404_NOT_FOUND,
            "The organization or the user doesn't exist.",
            rbac.ORG_NOT_FOUND,
            rbac.USER_NOT_FOUND,
        ),
        **error(status.HTTP_409_CONFLICT, "The user is already a member.", rbac.ALREADY_MEMBER),
    },
    dependencies=[Depends(require_admin)],
)
async def add_organization_member(
    org_id: OrgId, payload: MemberAdd, db: AsyncSession = Depends(get_db_session)
) -> MemberOut:
    """Add an existing user to the organization. Requires the platform `admin` role.

    Membership grants no permissions by itself; roles do, once granted.
    """
    membership, member = await rbac.add_member(db, org_id, payload.user_id)
    return _member_out(membership, member)


@router.delete(
    "/{org_id}/members/{user_id}",
    summary="Remove a member from an organization",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        **ADMIN_RESPONSES,
        **error(
            status.HTTP_404_NOT_FOUND,
            "The organization doesn't exist, or the user isn't a member.",
            rbac.ORG_NOT_FOUND,
            rbac.MEMBER_NOT_FOUND,
        ),
        **error(
            status.HTTP_409_CONFLICT,
            "The member still belongs to a group, or holds an organization role or a role in one of its projects.",
            rbac.MEMBER_IN_USE,
        ),
    },
    dependencies=[Depends(require_admin)],
)
async def remove_organization_member(
    org_id: OrgId, user_id: UserId, db: AsyncSession = Depends(get_db_session)
) -> None:
    """Remove a user from the organization. Requires the platform `admin` role.

    Refused while the member still belongs to one of the organization's groups, or holds
    an organization role or a role in one of its projects: remove those first.
    """
    await rbac.remove_member(db, org_id, user_id)


_GRANT_NOT_FOUND: Responses = error(
    status.HTTP_404_NOT_FOUND,
    "The organization or role doesn't exist, or the user isn't a member.",
    rbac.ORG_NOT_FOUND,
    rbac.MEMBER_NOT_FOUND,
    rbac.ROLE_NOT_FOUND,
)


@router.put(
    "/{org_id}/members/{user_id}/roles/{role_id}",
    summary="Grant an organization role to a member",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        **ADMIN_RESPONSES,
        **_GRANT_NOT_FOUND,
        **unprocessable("The role isn't one of the organization's own roles.", rbac.NOT_AN_ORG_ROLE),
    },
    dependencies=[Depends(require_admin)],
)
async def grant_organization_role(
    org_id: OrgId, user_id: UserId, role_id: RoleId, db: AsyncSession = Depends(get_db_session)
) -> None:
    """Grant one of the organization's roles to a member. Requires the platform `admin`
    role.

    Granting a role the member already holds changes nothing, so the request is safe to
    repeat. A project's role is granted in the project instead, with
    `PUT /api/projects/{project_id}/members/{user_id}/roles/{role_id}`.
    """
    await rbac.grant_organization_role(db, org_id, user_id, role_id)


@router.delete(
    "/{org_id}/members/{user_id}/roles/{role_id}",
    summary="Revoke an organization role from a member",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={**ADMIN_RESPONSES, **_GRANT_NOT_FOUND},
    dependencies=[Depends(require_admin)],
)
async def revoke_organization_role(
    org_id: OrgId, user_id: UserId, role_id: RoleId, db: AsyncSession = Depends(get_db_session)
) -> None:
    """Revoke an organization role from a member. Requires the platform `admin` role.

    Revoking a role the member doesn't hold changes nothing, so the request is safe to
    repeat.
    """
    await rbac.revoke_organization_role(db, org_id, user_id, role_id)
