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

"""admin role for every organization

Gives each existing organization its Admin role (PPLT-537). From this revision on,
``app.services.rbac.create_organization`` creates the role with every new
organization; this backfills the ones created before.

An organization that already has an organization role named "admin" in another case
or with extra spaces gets that role renamed to "Admin" instead of a second one, since
the name is reserved case-insensitively. The values are written out here rather than
imported from the service, so this migration keeps doing the same thing if the
service changes.

Downgrade leaves the roles in place. They're valid rows under the previous revision,
users may hold them by now, and the code doesn't record which ones this migration
added.

Revision ID: 817629b6e2c4
Revises: f7ffdabd4851
Create Date: 2026-12-16 16:08:50.584132

"""

import uuid
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "817629b6e2c4"
down_revision: Union[str, Sequence[str], None] = "f7ffdabd4851"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

ADMIN_ROLE_NAME = "Admin"
ADMIN_ROLE_DESCRIPTION = "Every permission in this organization and all of its projects."

_organizations = sa.table("organizations", sa.column("id", sa.Uuid()))
_roles = sa.table(
    "roles",
    sa.column("id", sa.Uuid()),
    sa.column("organization_id", sa.Uuid()),
    sa.column("project_id", sa.Uuid()),
    sa.column("name", sa.String()),
    sa.column("description", sa.String()),
)


def upgrade() -> None:
    """Add or normalize each organization's Admin role."""
    conn = op.get_bind()
    org_ids = list(conn.execute(sa.select(_organizations.c.id)).scalars())
    existing = conn.execute(
        sa.select(_roles.c.id, _roles.c.organization_id, _roles.c.name).where(
            _roles.c.project_id.is_(None),
            _roles.c.organization_id.is_not(None),
            sa.func.lower(sa.func.trim(_roles.c.name)) == ADMIN_ROLE_NAME.lower(),
        )
    ).all()
    has_admin = set()
    for role_id, org_id, name in existing:
        if org_id in has_admin:
            continue  # rename one per organization; a second would break uq_roles_org_name
        has_admin.add(org_id)
        if name != ADMIN_ROLE_NAME:
            conn.execute(_roles.update().where(_roles.c.id == role_id).values(name=ADMIN_ROLE_NAME))
    missing = [org_id for org_id in org_ids if org_id not in has_admin]
    if missing:
        op.bulk_insert(
            _roles,
            [
                {
                    "id": uuid.uuid4(),
                    "organization_id": org_id,
                    "project_id": None,
                    "name": ADMIN_ROLE_NAME,
                    "description": ADMIN_ROLE_DESCRIPTION,
                }
                for org_id in missing
            ],
        )


def downgrade() -> None:
    """Leave the Admin roles in place: see the module docstring."""
