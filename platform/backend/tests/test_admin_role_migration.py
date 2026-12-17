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

"""Migration 817629b6e2c4: every existing organization gets its Admin role.

Run against SQLite with the models' tables, as tests/test_permission_catalog.py does
for the catalog seed. CI's alembic job runs the upgrade against Postgres.
"""

from __future__ import annotations

import importlib.util
import uuid
from pathlib import Path
from types import ModuleType
from typing import Iterator

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.db import Base
from app.db import models  # noqa: F401  (registers the models on Base.metadata)
from app.services import rbac

_MIGRATION = (
    Path(__file__).resolve().parents[1] / "alembic" / "versions" / "817629b6e2c4_admin_role_for_every_organization.py"
)


def _load_migration() -> ModuleType:
    spec = importlib.util.spec_from_file_location("admin_role_for_every_organization", _MIGRATION)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


migration = _load_migration()


@pytest.fixture
def connection() -> Iterator[sa.Connection]:
    engine = sa.create_engine("sqlite://")
    with engine.begin() as conn:
        Base.metadata.create_all(conn)
        with Operations.context(MigrationContext.configure(conn)):
            yield conn
    engine.dispose()


def _add_org(conn: sa.Connection) -> uuid.UUID:
    """An organization written through the models' tables, so their Python-side
    defaults (provider scopes and the like) apply."""
    provider_id, org_id = uuid.uuid4(), uuid.uuid4()
    conn.execute(
        sa.insert(models.OidcProvider.__table__).values(
            id=provider_id,
            provider_id=f"p-{provider_id.hex[:8]}",
            display_name="P",
            issuer_url="https://idp",
            client_id="c",
            client_secret_encrypted=b"x",
        )
    )
    conn.execute(sa.insert(models.Organization.__table__).values(id=org_id, name="O", oidc_provider_id=provider_id))
    return org_id


def _add_role(conn: sa.Connection, org_id: uuid.UUID, name: str) -> None:
    conn.execute(sa.insert(models.Role.__table__).values(id=uuid.uuid4(), organization_id=org_id, name=name))


def _org_role_names(conn: sa.Connection, org_id: uuid.UUID) -> list[str]:
    roles = models.Role.__table__
    rows = conn.execute(
        sa.select(roles.c.name)
        .where(roles.c.organization_id == org_id, roles.c.project_id.is_(None))
        .order_by(roles.c.name)
    )
    return list(rows.scalars())


def test_the_migration_uses_the_services_name_and_description():
    assert migration.ADMIN_ROLE_NAME == rbac.ADMIN_ROLE_NAME
    assert migration.ADMIN_ROLE_DESCRIPTION == rbac.ADMIN_ROLE_DESCRIPTION


def test_every_organization_gets_one_admin_role(connection):
    first, second = _add_org(connection), _add_org(connection)
    _add_role(connection, first, "Design Engineer")

    migration.upgrade()

    assert _org_role_names(connection, first) == ["Admin", "Design Engineer"]
    assert _org_role_names(connection, second) == ["Admin"]


def test_a_case_variant_is_renamed_rather_than_duplicated(connection):
    org = _add_org(connection)
    _add_role(connection, org, " admin ")

    migration.upgrade()

    assert _org_role_names(connection, org) == ["Admin"]


def test_an_organization_that_already_has_admin_is_left_alone(connection):
    org = _add_org(connection)
    _add_role(connection, org, "Admin")

    migration.upgrade()

    assert _org_role_names(connection, org) == ["Admin"]


def test_no_organizations_means_nothing_to_do(connection):
    migration.upgrade()

    assert connection.execute(sa.text("SELECT COUNT(*) FROM roles")).scalar() == 0


def test_downgrade_leaves_the_roles(connection):
    org = _add_org(connection)
    migration.upgrade()

    migration.downgrade()

    assert _org_role_names(connection, org) == ["Admin"]


def test_an_exact_admin_is_kept_and_a_variant_is_renamed_away(connection):
    """Whatever order the rows come in, the exact "Admin" stays, and the variant gets a
    name that isn't reserved, so the organization ends up with one Admin role."""
    org = _add_org(connection)
    _add_role(connection, org, "ADMIN")
    _add_role(connection, org, "Admin")

    migration.upgrade()

    assert _org_role_names(connection, org) == ["ADMIN (renamed)", "Admin"]


def test_of_two_variants_one_becomes_admin_and_the_other_is_renamed(connection):
    org = _add_org(connection)
    _add_role(connection, org, "admin")
    _add_role(connection, org, " ADMIN ")

    migration.upgrade()

    names = _org_role_names(connection, org)
    assert "Admin" in names
    assert sum(rbac.is_admin_name(name) for name in names) == 1
    assert len(names) == 2


def test_other_organizations_are_handled_separately(connection):
    first, second = _add_org(connection), _add_org(connection)
    _add_role(connection, first, "admin")
    _add_role(connection, second, "Admin")
    _add_role(connection, second, "aDmIn")

    migration.upgrade()

    assert _org_role_names(connection, first) == ["Admin"]
    assert _org_role_names(connection, second) == ["Admin", "aDmIn (renamed)"]
