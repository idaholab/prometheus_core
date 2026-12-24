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

"""The permission catalog: ``/api/permissions``, ``/api/permissions/resources`` and
``/api/permissions/actions`` (PPLT-534, part of PPLT-533).

A permission is an action on a resource, such as ``read`` on ``project``. Roles bundle
permissions (PPLT-537), and role grants give roles to users and groups (PPLT-538). The
catalog itself is read-only: migrations seed it, because the route checks in PPLT-489
name its entries, so an entry created or renamed at runtime would match no route or
lock every caller out of one.

The names, and what each action covers, are in :mod:`app.permission_catalog`.

Any signed-in user can read the catalog. It holds names only, no user or tenant data,
and the role editor (PPLT-39) needs it to offer the permissions a role can hold.

The frontend doesn't call these routes yet, so ``frontend/src/lib/api/`` has no client
wrappers or types for them. They're added with the admin UI that uses them (PPLT-39).

The queries live in :mod:`app.services.rbac`, as for the organization and project
routers.
"""

from __future__ import annotations

import uuid
from typing import Sequence

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api_responses import AUTH_RESPONSES
from app.db import get_db_session
from app.db.models import Action, Resource
from app.openapi import SESSION_COOKIE, TAG_PERMISSIONS
from app.security import current_user
from app.services import rbac

router = APIRouter(
    prefix="/api/permissions",
    tags=[TAG_PERMISSIONS],
    responses=AUTH_RESPONSES,
    dependencies=[Depends(SESSION_COOKIE), Depends(current_user)],
)


# --------------------------------------------------------------------------- #
# Models
# --------------------------------------------------------------------------- #


class ResourceOut(BaseModel):
    """A kind of thing permissions are granted on, such as `project`."""

    id: uuid.UUID = Field(description="The resource's id.")
    name: str = Field(description="The resource's name. Unique, and stable: route checks refer to it.")


class ActionOut(BaseModel):
    """An operation a permission allows on a resource, such as `read`."""

    id: uuid.UUID = Field(description="The action's id.")
    name: str = Field(description="The action's name. Unique, and stable: route checks refer to it.")


class PermissionOut(BaseModel):
    """A grantable permission: one action on one resource."""

    id: uuid.UUID = Field(description="The permission's id. Role permission sets refer to permissions by this id.")
    resource: ResourceOut = Field(description="The resource the permission applies to.")
    action: ActionOut = Field(description="The action the permission allows.")


class ResourceList(BaseModel):
    """The catalog's resources."""

    resources: list[ResourceOut] = Field(description="Sorted by name.")


class ActionList(BaseModel):
    """The catalog's actions."""

    actions: list[ActionOut] = Field(description="Sorted by name.")


class PermissionList(BaseModel):
    """A list of permissions: the whole catalog, or one role's permission set."""

    permissions: list[PermissionOut] = Field(description="Sorted by resource name, then action name.")


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #


def _resource_out(resource: Resource) -> ResourceOut:
    return ResourceOut(id=resource.id, name=resource.name)


def _action_out(action: Action) -> ActionOut:
    return ActionOut(id=action.id, name=action.name)


def permission_list(rows: Sequence[rbac.PermissionRow]) -> PermissionList:
    """A :class:`PermissionList` from service rows. The roles router uses it too, for a
    role's permission set."""
    return PermissionList(
        permissions=[
            PermissionOut(id=permission.id, resource=_resource_out(resource), action=_action_out(action))
            for permission, resource, action in rows
        ]
    )


# --------------------------------------------------------------------------- #
# Routes
# --------------------------------------------------------------------------- #


@router.get("", summary="List permissions", response_model=PermissionList)
async def list_permissions(db: AsyncSession = Depends(get_db_session)) -> PermissionList:
    """Every permission a role can hold, each with its resource and action, sorted by
    resource name and then action name. Open to any signed-in user.

    The catalog changes only when the platform is upgraded, so a client can cache it
    for the length of a session.
    """
    return permission_list(await rbac.list_permissions(db))


@router.get("/resources", summary="List permission resources", response_model=ResourceList)
async def list_permission_resources(db: AsyncSession = Depends(get_db_session)) -> ResourceList:
    """Every resource in the permission catalog, sorted by name. Open to any signed-in
    user."""
    return ResourceList(resources=[_resource_out(resource) for resource in await rbac.list_resources(db)])


@router.get("/actions", summary="List permission actions", response_model=ActionList)
async def list_permission_actions(db: AsyncSession = Depends(get_db_session)) -> ActionList:
    """Every action in the permission catalog, sorted by name. Open to any signed-in
    user."""
    return ActionList(actions=[_action_out(action) for action in await rbac.list_actions(db)])
