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

"""Projects within an organization: ``/api/organizations/{org_id}/projects`` and
``/api/projects/{project_id}`` (PPLT-536), plus the project's members and their role
grants under ``/api/projects/{project_id}/members`` (PPLT-538). Part of PPLT-533.

A project is a workspace inside one organization; project-scoped roles and grants, which
later routers add, hang off it. The collection is nested under its organization, because
a project is created in and listed by one. A single project is reached by its id alone:
the id is globally unique and the project's organization is stored on its row, so the
server checks that organization itself rather than trusting one sent in the path.

The frontend doesn't call these routes yet, so ``frontend/src/lib/api/`` has no client
wrappers or types for them. They're added with the admin UI that uses them (PPLT-39),
rather than ahead of a caller.

Who can do what, until PPLT-489 lets organization Admins write:

* **Reads** are open to the users who hold a role in the project, to holders of its
  organization's Admin role and to platform admins. Belonging to the organization isn't
  enough. A project the caller can't see answers 404, the same as one that doesn't
  exist, so its id can't be probed.
* **Writes** need the platform ``admin`` role (:func:`app.security.require_admin`).

A project has no member table: its members are the users holding a role in it, and a
grant's path is the grant table's key, so a grant has no id of its own.

``deeplynx_project_id`` links a project to its counterpart in DeepLynx, but only as a
stored number, as for organizations: nothing here calls DeepLynx, and nothing reads the
column yet. Validating, provisioning and using it as the project's egress target is
PPLT-555. The only rule enforced today is that two projects can't claim the same id.

The rules, queries and visibility checks live in :mod:`app.services.rbac`, and this
module follows the layout of :mod:`app.routers.organizations`: its errors carry their
HTTP status and propagate to the handler ``app.main`` registers, so the routes only call
the service and shape the response.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any, Optional

from fastapi import APIRouter, Depends, Path, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api_responses import ADMIN_RESPONSES, AUTH_RESPONSES, Responses, error, unprocessable
from app.api_types import DeepLynxId, Name
from app.db import get_db_session
from app.db.models import Project
from app.openapi import SESSION_COOKIE, TAG_PROJECTS
from app.routers.roles import RoleRef, role_ref
from app.security import User, current_user, require_admin
from app.services import rbac

router = APIRouter(
    prefix="/api",
    tags=[TAG_PROJECTS],
    responses=AUTH_RESPONSES,
    dependencies=[Depends(SESSION_COOKIE)],
)

OrgId = Annotated[uuid.UUID, Path(description="The organization's id.")]
ProjectId = Annotated[uuid.UUID, Path(description="The project's id.")]
UserId = Annotated[uuid.UUID, Path(description="The user's id.")]
RoleId = Annotated[uuid.UUID, Path(description="The role's id.")]

_DEEPLYNX_NOTE = (
    "Stored as given: Prometheus doesn't check that the DeepLynx project exists, and doesn't keep the two in sync."
)

_ORG_NOT_FOUND: Responses = error(
    status.HTTP_404_NOT_FOUND, "No such organization, or the caller can't see it.", rbac.ORG_NOT_FOUND
)
_PROJECT_NOT_FOUND: Responses = error(
    status.HTTP_404_NOT_FOUND, "No such project, or the caller can't see it.", rbac.PROJECT_NOT_FOUND
)
_PROJECT_CONFLICT: Responses = error(
    status.HTTP_409_CONFLICT,
    "Another project in the organization has this name, or another project uses this DeepLynx project id.",
    rbac.PROJECT_NAME_TAKEN,
    rbac.DEEPLYNX_PROJECT_TAKEN,
)


# --------------------------------------------------------------------------- #
# Models
# --------------------------------------------------------------------------- #


class ProjectOut(BaseModel):
    """A project: a workspace inside one organization."""

    id: uuid.UUID = Field(description="The project's id.")
    organization_id: uuid.UUID = Field(description="The id of the organization the project belongs to.")
    name: str = Field(description="Display name. Unique within the organization.")
    description: Optional[str] = Field(default=None, description="Free-text description.")
    metadata: Optional[dict[str, Any]] = Field(default=None, description="Free-form attributes.")
    deeplynx_project_id: Optional[DeepLynxId] = Field(
        default=None,
        description="The matching project's numeric id in DeepLynx, if linked. " + _DEEPLYNX_NOTE,
    )
    created_at: datetime = Field(description="When the project was created.")


class ProjectList(BaseModel):
    """An organization's projects."""

    projects: list[ProjectOut] = Field(description="Sorted by name.")


class ProjectCreate(BaseModel):
    """A new project in the organization named in the path."""

    name: Name = Field(description="Display name. Unique within the organization.")
    description: Optional[str] = Field(default=None, max_length=3000, description="Free-text description.")
    metadata: Optional[dict[str, Any]] = Field(default=None, description="Free-form attributes.")
    deeplynx_project_id: Optional[DeepLynxId] = Field(
        default=None,
        description="The id of a project that already exists in DeepLynx. Unique across projects. " + _DEEPLYNX_NOTE,
    )

    model_config = {"json_schema_extra": {"examples": [{"name": "Core Design"}]}}


class ProjectUpdate(BaseModel):
    """A partial update, with JSON Merge Patch (RFC 7396) semantics. Send only the fields
    to change: a field left out of the body is left unchanged, and a field sent as `null`
    is cleared. Don't send every field with `null` for the ones you aren't changing, as
    some generated clients and form serializers do, or those fields are erased. A
    project's organization can't change."""

    name: Optional[Name] = Field(
        default=None, description="Display name. Unique within the organization. Can't be cleared: don't send `null`."
    )
    description: Optional[str] = Field(
        default=None, max_length=3000, description="Free-text description. `null` clears it."
    )
    metadata: Optional[dict[str, Any]] = Field(
        default=None, description="Free-form attributes; replaces the old value. `null` clears it."
    )
    deeplynx_project_id: Optional[DeepLynxId] = Field(
        default=None,
        description="The matching project's numeric id in DeepLynx. `null` clears it. " + _DEEPLYNX_NOTE,
    )

    # The example sends only the changed field, so Swagger's "Try it out" body doesn't
    # start with every field set to null, which would clear them
    model_config = {"json_schema_extra": {"examples": [{"name": "Core Design and Safety"}]}}


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #


def _project_out(project: Project) -> ProjectOut:
    return ProjectOut(
        id=project.id,
        organization_id=project.organization_id,
        name=project.name,
        description=project.description,
        metadata=project.metadata_,
        deeplynx_project_id=project.deeplynx_project_id,
        created_at=project.created_at,
    )


# --------------------------------------------------------------------------- #
# Routes
# --------------------------------------------------------------------------- #


@router.get(
    "/organizations/{org_id}/projects",
    summary="List an organization's projects",
    response_model=ProjectList,
    responses=_ORG_NOT_FOUND,
)
async def list_projects(
    org_id: OrgId, user: User = Depends(current_user), db: AsyncSession = Depends(get_db_session)
) -> ProjectList:
    """The organization's projects the caller can see, sorted by name: the ones where they
    hold a role, or all of them for a holder of the organization's Admin role or a
    platform admin. An organization the caller can't see answers 404."""
    await rbac.visible_organization(db, org_id, user)
    projects = await rbac.list_projects(db, org_id, member_id=await rbac.member_scope(db, user))
    return ProjectList(projects=[_project_out(project) for project in projects])


@router.post(
    "/organizations/{org_id}/projects",
    summary="Create a project",
    response_model=ProjectOut,
    status_code=status.HTTP_201_CREATED,
    responses={
        **ADMIN_RESPONSES,
        **_ORG_NOT_FOUND,
        **_PROJECT_CONFLICT,
    },
    dependencies=[Depends(require_admin)],
)
async def create_project(
    org_id: OrgId, payload: ProjectCreate, db: AsyncSession = Depends(get_db_session)
) -> ProjectOut:
    """Create a project in the organization. Requires the platform `admin` role.

    The project's organization is the one in the path, and it can't change afterwards.
    """
    project = await rbac.create_project(
        db,
        org_id,
        name=payload.name,
        description=payload.description,
        metadata=payload.metadata,
        deeplynx_project_id=payload.deeplynx_project_id,
    )
    return _project_out(project)


@router.get("/projects/{project_id}", summary="Get a project", response_model=ProjectOut, responses=_PROJECT_NOT_FOUND)
async def get_project(
    project_id: ProjectId, user: User = Depends(current_user), db: AsyncSession = Depends(get_db_session)
) -> ProjectOut:
    """One project, for the users who hold a role in it, holders of its organization's
    Admin role and platform admins."""
    return _project_out(await rbac.visible_project(db, project_id, user))


@router.patch(
    "/projects/{project_id}",
    summary="Update a project",
    response_model=ProjectOut,
    responses={
        **ADMIN_RESPONSES,
        **_PROJECT_NOT_FOUND,
        **_PROJECT_CONFLICT,
        **unprocessable("`name` was sent as `null`.", rbac.PROJECT_NAME_NOT_CLEARABLE),
    },
    dependencies=[Depends(require_admin)],
)
async def update_project(
    project_id: ProjectId, payload: ProjectUpdate, db: AsyncSession = Depends(get_db_session)
) -> ProjectOut:
    """Change a project's fields. Requires the platform `admin` role.

    A partial update with JSON Merge Patch (RFC 7396) semantics: send only the fields to
    change. A field left out of the body is left unchanged. A field sent as `null` is
    cleared, so don't send `null` for fields you aren't changing. `description`,
    `metadata` and `deeplynx_project_id` can be cleared; `name` can't, and sending `null`
    for it is a 422. A project's organization can't change.
    """
    return _project_out(await rbac.update_project(db, project_id, payload.model_dump(exclude_unset=True)))


# --------------------------------------------------------------------------- #
# Members and role grants
# --------------------------------------------------------------------------- #


class ProjectMemberOut(BaseModel):
    """A user holding at least one role in the project."""

    user_id: uuid.UUID = Field(description="The user's id.")
    username: str = Field(description="The user's username.")
    display_name: Optional[str] = Field(default=None, description="The user's display name, if set.")
    email: Optional[str] = Field(default=None, description="The user's email, if set.")
    roles: list[RoleRef] = Field(description="The roles the user holds in the project, sorted by name.")


class ProjectMemberList(BaseModel):
    """The project's members."""

    members: list[ProjectMemberOut] = Field(description="Sorted by username.")


_GRANT_NOT_FOUND: Responses = error(
    status.HTTP_404_NOT_FOUND,
    "The project, user or role doesn't exist.",
    rbac.PROJECT_NOT_FOUND,
    rbac.USER_NOT_FOUND,
    rbac.ROLE_NOT_FOUND,
)


@router.get(
    "/projects/{project_id}/members",
    summary="List a project's members",
    response_model=ProjectMemberList,
    responses=_PROJECT_NOT_FOUND,
)
async def list_project_members(
    project_id: ProjectId, user: User = Depends(current_user), db: AsyncSession = Depends(get_db_session)
) -> ProjectMemberList:
    """The users who hold a role in the project, sorted by username, each with their roles
    there. Open to whoever can see the project."""
    await rbac.visible_project(db, project_id, user)
    rows = await rbac.list_project_members(db, project_id)
    return ProjectMemberList(
        members=[
            ProjectMemberOut(
                user_id=member.id,
                username=member.username,
                display_name=member.display_name,
                email=member.email,
                roles=[role_ref(role) for role in roles],
            )
            for member, roles in rows
        ]
    )


@router.put(
    "/projects/{project_id}/members/{user_id}/roles/{role_id}",
    summary="Grant a role to a user in a project",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        **ADMIN_RESPONSES,
        **_GRANT_NOT_FOUND,
        **unprocessable(
            "The user isn't a member of the project's organization, the role belongs to another project or "
            "organization, or the role is the organization's Admin role.",
            rbac.NOT_AN_ORG_MEMBER,
            rbac.NOT_A_PROJECT_ROLE,
            rbac.ADMIN_NOT_A_PROJECT_GRANT,
        ),
    },
    dependencies=[Depends(require_admin)],
)
async def grant_project_role(
    project_id: ProjectId, user_id: UserId, role_id: RoleId, db: AsyncSession = Depends(get_db_session)
) -> None:
    """Grant a role to a user in the project. Requires the platform `admin` role.

    The user must be a member of the project's organization. The role can be one of the
    project's own roles or one of its organization's roles, except the Admin role, which
    already covers every project. Granting a role the user already holds there changes
    nothing, so the request is safe to repeat.
    """
    await rbac.grant_project_role(db, project_id, user_id, role_id)


@router.delete(
    "/projects/{project_id}/members/{user_id}/roles/{role_id}",
    summary="Revoke a role from a user in a project",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={**ADMIN_RESPONSES, **_GRANT_NOT_FOUND},
    dependencies=[Depends(require_admin)],
)
async def revoke_project_role(
    project_id: ProjectId, user_id: UserId, role_id: RoleId, db: AsyncSession = Depends(get_db_session)
) -> None:
    """Revoke a role from a user in the project. Requires the platform `admin` role.

    Revoking a role the user doesn't hold there changes nothing, so the request is safe
    to repeat. A user whose last role in the project is revoked is no longer one of its
    members.
    """
    await rbac.revoke_project_role(db, project_id, user_id, role_id)
