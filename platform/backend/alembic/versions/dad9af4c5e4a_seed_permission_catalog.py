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

"""seed permission catalog

Seeds ``actions``, ``resources`` and ``permissions`` with the vocabulary in
``app/permission_catalog.py`` (PPLT-534), which follows DeepLynx Nexus.

The names are written out here rather than imported, so this migration keeps
seeding the same rows after the module changes; a later change gets its own
migration. ``tests/test_permission_catalog.py`` checks that the module and the
migrations still agree.

Ids are derived from the names (UUID v5), so every database gets the same ids
and a later migration can find a row without looking it up by name.

Revision ID: dad9af4c5e4a
Revises: b45ab8e34eb9
Create Date: 2026-12-15 11:54:17.896967

"""

import uuid
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "dad9af4c5e4a"
down_revision: Union[str, Sequence[str], None] = "b45ab8e34eb9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# A fixed namespace for the catalog's ids. Never change it: rows seeded with it
# would no longer match the ids computed here.
_NAMESPACE = uuid.UUID("6f1b2c0e-5d3a-4e7f-9b8c-1a2d3e4f5a6b")

ACTIONS = ("read", "write", "update")
RESOURCES = ("artifact", "organization", "permission", "project", "role", "user", "workflow")
# Every resource takes every action, except the read-only catalog itself
PERMISSIONS = tuple(
    (resource, action) for resource in RESOURCES for action in ACTIONS if resource != "permission" or action == "read"
)


def action_id(name: str) -> uuid.UUID:
    return uuid.uuid5(_NAMESPACE, f"action:{name}")


def resource_id(name: str) -> uuid.UUID:
    return uuid.uuid5(_NAMESPACE, f"resource:{name}")


def permission_id(resource: str, action: str) -> uuid.UUID:
    return uuid.uuid5(_NAMESPACE, f"permission:{resource}:{action}")


_actions = sa.table("actions", sa.column("id", sa.Uuid()), sa.column("name", sa.String()))
_resources = sa.table("resources", sa.column("id", sa.Uuid()), sa.column("name", sa.String()))
_permissions = sa.table(
    "permissions",
    sa.column("id", sa.Uuid()),
    sa.column("resource_id", sa.Uuid()),
    sa.column("action_id", sa.Uuid()),
)
_role_permissions = sa.table("role_permissions", sa.column("permission_id", sa.Uuid()))


def upgrade() -> None:
    """Insert the catalog."""
    op.bulk_insert(_actions, [{"id": action_id(name), "name": name} for name in ACTIONS])
    op.bulk_insert(_resources, [{"id": resource_id(name), "name": name} for name in RESOURCES])
    op.bulk_insert(
        _permissions,
        [
            {
                "id": permission_id(resource, action),
                "resource_id": resource_id(resource),
                "action_id": action_id(action),
            }
            for resource, action in PERMISSIONS
        ],
    )


def downgrade() -> None:
    """Remove the seeded rows, and only those.

    Roles may hold seeded permissions by now, and ``role_permissions`` has no
    ``ON DELETE`` rule, so those grants are removed first. Downgrading past this
    revision takes the catalog away, so a role can't keep a permission that no
    longer exists. Other rows are left alone; a permission added by hand on a
    seeded resource or action makes the downgrade fail on its foreign key rather
    than delete it.
    """
    seeded_permissions = [permission_id(resource, action) for resource, action in PERMISSIONS]
    op.execute(_role_permissions.delete().where(_role_permissions.c.permission_id.in_(seeded_permissions)))
    op.execute(_permissions.delete().where(_permissions.c.id.in_(seeded_permissions)))
    op.execute(_resources.delete().where(_resources.c.id.in_([resource_id(name) for name in RESOURCES])))
    op.execute(_actions.delete().where(_actions.c.id.in_([action_id(name) for name in ACTIONS])))
