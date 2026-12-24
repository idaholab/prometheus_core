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

"""unique role names per scope

Replaces ``uq_roles_scope_name`` on ``(organization_id, project_id, name)`` with two
partial unique indexes (PPLT-537). A role sets exactly one of its scope columns, and
Postgres treats NULLs as distinct, so the old constraint never caught a duplicate name
(design note 1 in ``docs/design/database_schema.md``). The new indexes compare only
the column that's set:

* ``uq_roles_org_name``: ``(organization_id, name)`` for org roles
* ``uq_roles_project_name``: ``(project_id, name)`` for project roles

No route created roles before this revision, so no existing rows can break the new
indexes.

Revision ID: f7ffdabd4851
Revises: dad9af4c5e4a
Create Date: 2026-12-16 13:06:11.506412

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f7ffdabd4851"
down_revision: Union[str, Sequence[str], None] = "dad9af4c5e4a"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Swap the constraint for the two partial unique indexes."""
    op.drop_constraint("uq_roles_scope_name", "roles", type_="unique")
    op.create_index(
        "uq_roles_org_name",
        "roles",
        ["organization_id", "name"],
        unique=True,
        postgresql_where=sa.text("project_id IS NULL"),
    )
    op.create_index(
        "uq_roles_project_name",
        "roles",
        ["project_id", "name"],
        unique=True,
        postgresql_where=sa.text("organization_id IS NULL"),
    )


def downgrade() -> None:
    """Restore the original constraint. Rows the indexes allowed also satisfy it,
    since it's weaker."""
    op.drop_index("uq_roles_project_name", table_name="roles")
    op.drop_index("uq_roles_org_name", table_name="roles")
    op.create_unique_constraint("uq_roles_scope_name", "roles", ["organization_id", "project_id", "name"])
