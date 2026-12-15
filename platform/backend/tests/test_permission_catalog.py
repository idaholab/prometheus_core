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

"""The permission catalog's names (app/permission_catalog.py) and the migration that
seeds them (dad9af4c5e4a).

The migration keeps its own copy of the names, so it stays frozen when the module
changes. These tests fail if the two drift apart, and run the migration's upgrade and
downgrade against SQLite. CI's alembic job runs the upgrade against Postgres.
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

from app import permission_catalog as catalog
from app.db import Base
from app.db import models  # noqa: F401  (registers the models on Base.metadata)

_MIGRATION = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "dad9af4c5e4a_seed_permission_catalog.py"


def _load_migration() -> ModuleType:
    spec = importlib.util.spec_from_file_location("seed_permission_catalog", _MIGRATION)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


migration = _load_migration()


# --------------------------------------------------------------------------- #
# The names
# --------------------------------------------------------------------------- #


def test_the_migration_seeds_the_names_the_code_uses():
    assert migration.ACTIONS == catalog.ACTIONS
    assert migration.RESOURCES == catalog.RESOURCES
    assert migration.PERMISSIONS == catalog.PERMISSIONS


def test_the_actions_are_read_write_and_update():
    assert catalog.ACTIONS == ("read", "write", "update")


def test_names_are_singular_snake_case_and_unique():
    for name in catalog.RESOURCES + catalog.ACTIONS:
        assert name == name.lower() and " " not in name and "-" not in name, name
    assert len(set(catalog.RESOURCES)) == len(catalog.RESOURCES)
    assert len(set(catalog.PERMISSIONS)) == len(catalog.PERMISSIONS)


def test_every_resource_takes_every_action_except_the_read_only_catalog():
    pairs = set(catalog.PERMISSIONS)
    for resource in catalog.RESOURCES:
        expected = {catalog.READ} if resource == catalog.PERMISSION else set(catalog.ACTIONS)
        assert {action for res, action in pairs if res == resource} == expected, resource


def test_ids_are_stable_and_distinct():
    ids = (
        [migration.action_id(name) for name in catalog.ACTIONS]
        + [migration.resource_id(name) for name in catalog.RESOURCES]
        + [migration.permission_id(resource, action) for resource, action in catalog.PERMISSIONS]
    )
    assert len(set(ids)) == len(ids)
    # Pinned: a changed namespace or id formula would give existing databases new ids
    assert migration.action_id("read") == uuid.uuid5(uuid.UUID("6f1b2c0e-5d3a-4e7f-9b8c-1a2d3e4f5a6b"), "action:read")


# --------------------------------------------------------------------------- #
# Upgrade and downgrade
# --------------------------------------------------------------------------- #


@pytest.fixture
def connection() -> Iterator[sa.Connection]:
    """A SQLite database at the schema before this migration (the models' tables,
    empty), with Alembic's ``op`` bound to it."""
    engine = sa.create_engine("sqlite://")
    with engine.begin() as conn:
        conn.exec_driver_sql("PRAGMA foreign_keys = ON")
        Base.metadata.create_all(conn)
        with Operations.context(MigrationContext.configure(conn)):
            yield conn
    engine.dispose()


def _names(conn: sa.Connection, table: str) -> set[str]:
    return set(conn.execute(sa.text(f"SELECT name FROM {table}")).scalars())


def _pairs(conn: sa.Connection) -> set[tuple[str, str]]:
    rows = conn.execute(
        sa.text(
            "SELECT r.name, a.name FROM permissions p "
            "JOIN resources r ON r.id = p.resource_id JOIN actions a ON a.id = p.action_id"
        )
    )
    return {(resource, action) for resource, action in rows}


def test_upgrade_seeds_the_catalog(connection):
    migration.upgrade()

    assert _names(connection, "actions") == set(catalog.ACTIONS)
    assert _names(connection, "resources") == set(catalog.RESOURCES)
    assert _pairs(connection) == set(catalog.PERMISSIONS)


def test_downgrade_removes_the_seed_and_the_grants_that_use_it(connection):
    migration.upgrade()
    role_id = uuid.uuid4()
    connection.execute(sa.text("INSERT INTO roles (id, name) VALUES (:id, 'Design Engineer')"), {"id": role_id.hex})
    connection.execute(
        sa.text("INSERT INTO role_permissions (id, role_id, permission_id) VALUES (:id, :role, :perm)"),
        {"id": uuid.uuid4().hex, "role": role_id.hex, "perm": migration.permission_id("project", "read").hex},
    )

    migration.downgrade()

    for table in ("actions", "resources", "permissions", "role_permissions"):
        assert connection.execute(sa.text(f"SELECT COUNT(*) FROM {table}")).scalar() == 0, table
    assert connection.execute(sa.text("SELECT COUNT(*) FROM roles")).scalar() == 1


def test_downgrade_leaves_rows_it_did_not_seed(connection):
    migration.upgrade()
    connection.execute(sa.text("INSERT INTO actions (id, name) VALUES (:id, 'approve')"), {"id": uuid.uuid4().hex})

    migration.downgrade()

    assert _names(connection, "actions") == {"approve"}


def test_upgrade_after_downgrade_seeds_again(connection):
    migration.upgrade()
    migration.downgrade()
    migration.upgrade()

    assert _pairs(connection) == set(catalog.PERMISSIONS)
