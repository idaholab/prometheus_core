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

"""Roles and their permission sets: ``/api/organizations/{org_id}/roles``,
``/api/projects/{project_id}/roles`` and ``/api/roles/{role_id}`` (PPLT-537, part of
PPLT-533).

A role is a named set of permissions from the catalog (:mod:`app.routers.permissions`),
scoped to one organization or one project. The scope is the URL the role is created
at, and it can't change. A single role is reached by its id alone, as a project is:
the id is globally unique and the role's scope is stored on its row, so the server
checks that scope itself rather than trusting one sent in the path. Granting a role
to a user is PPLT-538.

The frontend doesn't call these routes yet, so ``frontend/src/lib/api/`` has no client
wrappers or types for them. They're added with the role editor that uses them (PPLT-39).

Who can do what, until PPLT-489 adds per-organization admins:

* **Reads** are open to whoever can see the role's organization or project: the
  organization's members for an organization role, and for a project role whoever can
  see the project (:func:`app.services.rbac.visible_project`). A role the caller can't
  see answers 404, the same as one that doesn't exist.
* **Writes** need the platform ``admin`` role (:func:`app.security.require_admin`).

The rules and queries live in :mod:`app.services.rbac`, and this module follows the
layout of :mod:`app.routers.projects`.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Optional, Sequence

from fastapi import APIRouter, Depends, Path, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api_responses import ADMIN_RESPONSES, AUTH_RESPONSES, Responses, error, unprocessable
from app.api_types import Name
from app.db import get_db_session
from app.db.models import Role
from app.openapi import SESSION_COOKIE, TAG_ROLES
from app.routers.permissions import PermissionList, permission_list
from app.security import User, current_user, require_admin
from app.services import rbac

router = APIRouter(
    prefix="/api",
    tags=[TAG_ROLES],
    responses=AUTH_RESPONSES,
    dependencies=[Depends(SESSION_COOKIE)],
)

OrgId = Annotated[uuid.UUID, Path(description="The organization's id.")]
ProjectId = Annotated[uuid.UUID, Path(description="The project's id.")]
RoleId = Annotated[uuid.UUID, Path(description="The role's id.")]

_ORG_NOT_FOUND: Responses = error(
    status.HTTP_404_NOT_FOUND, "No such organization, or the caller can't see it.", rbac.ORG_NOT_FOUND
)
_PROJECT_NOT_FOUND: Responses = error(
    status.HTTP_404_NOT_FOUND, "No such project, or the caller can't see it.", rbac.PROJECT_NOT_FOUND
)
_ROLE_NOT_FOUND: Responses = error(
    status.HTTP_404_NOT_FOUND, "No such role, or the caller can't see it.", rbac.ROLE_NOT_FOUND
)
_ROLE_NAME_TAKEN: Responses = error(
    status.HTTP_409_CONFLICT,
    "Another role in the same organization or project has this name.",
    rbac.ROLE_NAME_TAKEN,
)
_ADMIN_NAME_RESERVED: Responses = unprocessable(
    "`name` is the reserved name `Admin`, in any case.", rbac.ADMIN_NAME_RESERVED
)


# --------------------------------------------------------------------------- #
# Models
# --------------------------------------------------------------------------- #


class RoleOut(BaseModel):
    """A role: a named set of permissions, scoped to one organization or one project.
    Exactly one of `organization_id` and `project_id` is set."""

    id: uuid.UUID = Field(description="The role's id.")
    organization_id: Optional[uuid.UUID] = Field(
        default=None, description="The organization the role belongs to, for an organization role."
    )
    project_id: Optional[uuid.UUID] = Field(
        default=None, description="The project the role belongs to, for a project role."
    )
    name: str = Field(description="Display name. Unique within the role's organization or project.")
    description: Optional[str] = Field(default=None, description="Free-text description.")
    is_admin: bool = Field(
        description=(
            "Whether this is the organization's Admin role, the role meant to grant everything in the "
            "organization and its projects. Its holders can see every project in the organization, but every "
            "write still needs the platform `admin` role. Every organization has exactly one, created with it. Use this field rather "
            "than comparing names."
        )
    )
    created_at: datetime = Field(description="When the role was created.")


class RoleRef(BaseModel):
    """A role a member holds, as member lists show it."""

    id: uuid.UUID = Field(description="The role's id.")
    name: str = Field(description="The role's name.")
    is_admin: bool = Field(description="Whether this is the organization's Admin role.")


def role_ref(role: Role) -> RoleRef:
    """A :class:`RoleRef` for *role*. The organization and project member lists use it."""
    return RoleRef(id=role.id, name=role.name, is_admin=rbac.is_admin_role(role))


class RoleList(BaseModel):
    """An organization's or a project's roles."""

    roles: list[RoleOut] = Field(description="Sorted by name.")


class RoleCreate(BaseModel):
    """A new role in the organization or project named in the path."""

    name: Name = Field(description="Display name. Unique within the organization or project.")
    description: Optional[str] = Field(default=None, max_length=3000, description="Free-text description.")

    model_config = {"json_schema_extra": {"examples": [{"name": "Design Engineer"}]}}


class RoleUpdate(BaseModel):
    """A partial update, with JSON Merge Patch (RFC 7396) semantics. Send only the fields
    to change: a field left out of the body is left unchanged, and a field sent as `null`
    is cleared. A role's organization or project can't change."""

    name: Optional[Name] = Field(
        default=None,
        description="Display name. Unique within the organization or project. Can't be cleared: don't send `null`.",
    )
    description: Optional[str] = Field(
        default=None, max_length=3000, description="Free-text description. `null` clears it."
    )

    # The example sends only the changed field, so Swagger's "Try it out" body doesn't
    # start with every field set to null, which would clear them
    model_config = {"json_schema_extra": {"examples": [{"name": "Senior Design Engineer"}]}}


class RolePermissionsUpdate(BaseModel):
    """The role's complete new permission set."""

    permission_ids: list[uuid.UUID] = Field(
        max_length=1000,
        description=(
            "Ids of permissions from `GET /api/permissions`. Replaces the role's whole set: a permission "
            "left out is removed. Repeated ids count once, and an empty list removes every permission."
        ),
    )

    model_config = {"json_schema_extra": {"examples": [{"permission_ids": ["a577944e-71dd-57ef-8d99-2f7bc6829b66"]}]}}


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #


def _role_out(role: Role) -> RoleOut:
    return RoleOut(
        id=role.id,
        organization_id=role.organization_id,
        project_id=role.project_id,
        name=role.name,
        description=role.description,
        is_admin=rbac.is_admin_role(role),
        created_at=role.created_at,
    )


def _role_list(roles: Sequence[Role]) -> RoleList:
    return RoleList(roles=[_role_out(role) for role in roles])


# --------------------------------------------------------------------------- #
# Routes: an organization's or a project's roles
# --------------------------------------------------------------------------- #


@router.get(
    "/organizations/{org_id}/roles",
    summary="List an organization's roles",
    response_model=RoleList,
    responses=_ORG_NOT_FOUND,
)
async def list_organization_roles(
    org_id: OrgId, user: User = Depends(current_user), db: AsyncSession = Depends(get_db_session)
) -> RoleList:
    """The organization's own roles, sorted by name. Roles of its projects aren't
    included; list those per project. Open to the organization's members and platform
    admins; an organization the caller can't see answers 404."""
    await rbac.visible_organization(db, org_id, user)
    return _role_list(await rbac.list_organization_roles(db, org_id))


@router.post(
    "/organizations/{org_id}/roles",
    summary="Create an organization role",
    response_model=RoleOut,
    status_code=status.HTTP_201_CREATED,
    responses={**ADMIN_RESPONSES, **_ORG_NOT_FOUND, **_ROLE_NAME_TAKEN, **_ADMIN_NAME_RESERVED},
    dependencies=[Depends(require_admin)],
)
async def create_organization_role(
    org_id: OrgId, payload: RoleCreate, db: AsyncSession = Depends(get_db_session)
) -> RoleOut:
    """Create a role in the organization. Requires the platform `admin` role.

    The role starts with no permissions; set them with
    `PUT /api/roles/{role_id}/permissions`. Its organization can't change afterwards.
    `Admin` is reserved: the organization already has its Admin role.
    """
    role = await rbac.create_organization_role(db, org_id, name=payload.name, description=payload.description)
    return _role_out(role)


@router.get(
    "/projects/{project_id}/roles",
    summary="List a project's roles",
    response_model=RoleList,
    responses=_PROJECT_NOT_FOUND,
)
async def list_project_roles(
    project_id: ProjectId, user: User = Depends(current_user), db: AsyncSession = Depends(get_db_session)
) -> RoleList:
    """The project's roles, sorted by name. Open to whoever can see the project: the users
    who hold a role in it, its organization's Admins and platform admins. A project the
    caller can't see answers 404."""
    await rbac.visible_project(db, project_id, user)
    return _role_list(await rbac.list_project_roles(db, project_id))


@router.post(
    "/projects/{project_id}/roles",
    summary="Create a project role",
    response_model=RoleOut,
    status_code=status.HTTP_201_CREATED,
    responses={**ADMIN_RESPONSES, **_PROJECT_NOT_FOUND, **_ROLE_NAME_TAKEN, **_ADMIN_NAME_RESERVED},
    dependencies=[Depends(require_admin)],
)
async def create_project_role(
    project_id: ProjectId, payload: RoleCreate, db: AsyncSession = Depends(get_db_session)
) -> RoleOut:
    """Create a role in the project. Requires the platform `admin` role.

    The role starts with no permissions; set them with
    `PUT /api/roles/{role_id}/permissions`. Its project can't change afterwards.
    `Admin` is reserved for the organization's Admin role.
    """
    role = await rbac.create_project_role(db, project_id, name=payload.name, description=payload.description)
    return _role_out(role)


# --------------------------------------------------------------------------- #
# Routes: one role
# --------------------------------------------------------------------------- #


@router.get("/roles/{role_id}", summary="Get a role", response_model=RoleOut, responses=_ROLE_NOT_FOUND)
async def get_role(
    role_id: RoleId, user: User = Depends(current_user), db: AsyncSession = Depends(get_db_session)
) -> RoleOut:
    """One role, for whoever can see its organization or project."""
    return _role_out(await rbac.visible_role(db, role_id, user))


@router.patch(
    "/roles/{role_id}",
    summary="Update a role",
    response_model=RoleOut,
    responses={
        **ADMIN_RESPONSES,
        **_ROLE_NOT_FOUND,
        **error(
            status.HTTP_409_CONFLICT,
            "Another role in the same organization or project has this name, or the role is the Admin role, "
            "which can't be renamed.",
            rbac.ROLE_NAME_TAKEN,
            rbac.ADMIN_ROLE_NOT_RENAMABLE,
        ),
        **unprocessable(
            "`name` was sent as `null`, or as the reserved name `Admin`.",
            rbac.ROLE_NAME_NOT_CLEARABLE,
            rbac.ADMIN_NAME_RESERVED,
        ),
    },
    dependencies=[Depends(require_admin)],
)
async def update_role(role_id: RoleId, payload: RoleUpdate, db: AsyncSession = Depends(get_db_session)) -> RoleOut:
    """Change a role's name or description. Requires the platform `admin` role.

    A partial update with JSON Merge Patch (RFC 7396) semantics: send only the fields to
    change. `description` can be cleared with `null`; `name` can't, and sending `null`
    for it is a 422. A role's organization or project can't change. To change what the
    role allows, use `PUT /api/roles/{role_id}/permissions`.

    The Admin role's description can change, but its name can't, and no other role can
    be renamed to `Admin`.
    """
    return _role_out(await rbac.update_role(db, role_id, payload.model_dump(exclude_unset=True)))


@router.delete(
    "/roles/{role_id}",
    summary="Delete a role",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        **ADMIN_RESPONSES,
        **_ROLE_NOT_FOUND,
        **error(
            status.HTTP_409_CONFLICT,
            "A user or group still holds the role, or it's the Admin role, which can't be deleted.",
            rbac.ROLE_IN_USE,
            rbac.ADMIN_ROLE_NOT_DELETABLE,
        ),
    },
    dependencies=[Depends(require_admin)],
)
async def delete_role(role_id: RoleId, db: AsyncSession = Depends(get_db_session)) -> None:
    """Delete a role and its permission set. Requires the platform `admin` role.

    Refused while any user or group holds the role, in its organization or project:
    revoke those grants first. The Admin role can't be deleted.
    """
    await rbac.delete_role(db, role_id)


# --------------------------------------------------------------------------- #
# Routes: a role's permission set
# --------------------------------------------------------------------------- #


@router.get(
    "/roles/{role_id}/permissions",
    summary="List a role's permissions",
    response_model=PermissionList,
    responses=_ROLE_NOT_FOUND,
)
async def list_role_permissions(
    role_id: RoleId, user: User = Depends(current_user), db: AsyncSession = Depends(get_db_session)
) -> PermissionList:
    """The permissions the role grants, each with its resource and action, sorted as
    the catalog is. The Admin role is defined to hold every permission, so it lists the
    whole catalog. Open to whoever can see the role."""
    await rbac.visible_role(db, role_id, user)
    return permission_list(await rbac.list_role_permissions(db, role_id))


@router.put(
    "/roles/{role_id}/permissions",
    summary="Replace a role's permissions",
    response_model=PermissionList,
    responses={
        **ADMIN_RESPONSES,
        **_ROLE_NOT_FOUND,
        **error(
            status.HTTP_409_CONFLICT,
            "Another request changed the role's permissions at the same time, which is safe to retry, or the "
            "role is the Admin role, whose permissions are fixed.",
            rbac.ROLE_PERMISSIONS_CHANGED,
            rbac.ADMIN_ROLE_PERMISSIONS_FIXED,
        ),
        **unprocessable("An id in `permission_ids` isn't a permission in the catalog.", rbac.UNKNOWN_PERMISSION),
    },
    dependencies=[Depends(require_admin)],
)
async def set_role_permissions(
    role_id: RoleId, payload: RolePermissionsUpdate, db: AsyncSession = Depends(get_db_session)
) -> PermissionList:
    """Replace the role's whole permission set. Requires the platform `admin` role.

    A permission left out of `permission_ids` is removed, and an empty list removes them
    all. If any id isn't in the catalog, nothing changes and the answer is 422. Sending
    the same set again changes nothing, so the request is safe to repeat. Answers with
    the role's new permission set. The Admin role's set can't be changed: it has every
    permission.
    """
    return permission_list(await rbac.set_role_permissions(db, role_id, payload.permission_ids))
