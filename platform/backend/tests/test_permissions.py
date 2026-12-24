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

"""The permission catalog: /api/permissions, /api/permissions/resources and
/api/permissions/actions.

Read-only, and open to any signed-in user. The tests build their own catalog rows
rather than relying on the seed migration, so they check the routes, not the seed.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from tests.rbac_factories import client_as, make_action, make_permission, make_resource

ROUTES = ["/api/permissions", "/api/permissions/resources", "/api/permissions/actions"]


async def _catalog(db):
    """Two resources and two actions, inserted out of order, and three of the four
    pairs as permissions."""
    workflow = await make_resource(db, "workflow")
    project = await make_resource(db, "project")
    update = await make_action(db, "update")
    read = await make_action(db, "read")
    await make_permission(db, workflow, read)
    await make_permission(db, project, update)
    await make_permission(db, project, read)
    return {"workflow": workflow, "project": project, "read": read, "update": update}


@pytest.mark.parametrize("path", ROUTES)
async def test_unauthenticated_gets_401(wire_db_session, path):
    from app.main import app

    assert TestClient(app).get(path).status_code == 401


@pytest.mark.parametrize("role", ["user", "admin"])
async def test_any_signed_in_user_reads_the_catalog(monkeypatch, wire_db_session, role):
    await _catalog(wire_db_session)
    client = client_as(monkeypatch, username="bob", role=role)

    for path in ROUTES:
        assert client.get(path).status_code == 200, path


async def test_permissions_are_sorted_by_resource_then_action(monkeypatch, wire_db_session):
    rows = await _catalog(wire_db_session)
    client = client_as(monkeypatch, username="bob", role="user")

    body = client.get("/api/permissions").json()
    pairs = [(p["resource"]["name"], p["action"]["name"]) for p in body["permissions"]]
    assert pairs == [("project", "read"), ("project", "update"), ("workflow", "read")]

    first = body["permissions"][0]
    assert first["resource"] == {"id": str(rows["project"].id), "name": "project"}
    assert first["action"] == {"id": str(rows["read"].id), "name": "read"}
    assert set(first) == {"id", "resource", "action"}


async def test_resources_and_actions_are_sorted_by_name(monkeypatch, wire_db_session):
    rows = await _catalog(wire_db_session)
    client = client_as(monkeypatch, username="bob", role="user")

    resources = client.get("/api/permissions/resources").json()["resources"]
    assert resources == [
        {"id": str(rows["project"].id), "name": "project"},
        {"id": str(rows["workflow"].id), "name": "workflow"},
    ]
    actions = client.get("/api/permissions/actions").json()["actions"]
    assert [a["name"] for a in actions] == ["read", "update"]


async def test_resources_and_actions_without_permissions_are_still_listed(monkeypatch, wire_db_session):
    await make_resource(wire_db_session, "artifact")
    await make_action(wire_db_session, "approve")
    client = client_as(monkeypatch, username="bob", role="user")

    assert [r["name"] for r in client.get("/api/permissions/resources").json()["resources"]] == ["artifact"]
    assert [a["name"] for a in client.get("/api/permissions/actions").json()["actions"]] == ["approve"]
    assert client.get("/api/permissions").json() == {"permissions": []}


async def test_an_empty_catalog_returns_empty_lists(monkeypatch, wire_db_session):
    client = client_as(monkeypatch, username="bob", role="user")

    assert client.get("/api/permissions").json() == {"permissions": []}
    assert client.get("/api/permissions/resources").json() == {"resources": []}
    assert client.get("/api/permissions/actions").json() == {"actions": []}


@pytest.mark.parametrize("method", ["post", "put", "patch", "delete"])
async def test_the_catalog_has_no_write_routes(monkeypatch, wire_db_session, method):
    client = client_as(monkeypatch, username="root", role="admin")

    for path in ROUTES:
        assert getattr(client, method)(path).status_code == 405, (method, path)
