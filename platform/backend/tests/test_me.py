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

"""GET /api/auth/me: the signed-in user, with their organization memberships and role
grants, each role with its permissions."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event

from tests.rbac_factories import (
    client_as,
    grant_org_role,
    grant_project_role,
    make_action,
    make_member,
    make_org,
    make_permission,
    make_project,
    make_provider,
    make_resource,
    make_role,
    make_role_permission,
    make_user,
)


async def _catalog(db):
    """read and update on project, read on artifact."""
    project, artifact = await make_resource(db, "project"), await make_resource(db, "artifact")
    read, update = await make_action(db, "read"), await make_action(db, "update")
    return {
        "project:read": await make_permission(db, project, read),
        "project:update": await make_permission(db, project, update),
        "artifact:read": await make_permission(db, artifact, read),
    }


def _perms(role: dict) -> list[str]:
    return [f"{p['resource']}:{p['action']}" for p in role["permissions"]]


async def test_unauthenticated_gets_401(wire_db_session):
    from app.main import app

    assert TestClient(app).get("/api/auth/me").status_code == 401


async def test_the_existing_fields_are_unchanged_and_organizations_is_added(monkeypatch, wire_db_session):
    await make_user(wire_db_session, "bob")

    body = client_as(monkeypatch, username="bob", role="user").get("/api/auth/me").json()
    assert body == {"identifier": "bob", "role": "user", "provider": "credentials", "organizations": []}


async def test_org_and_project_roles_show_with_their_permissions(monkeypatch, wire_db_session):
    db = wire_db_session
    catalog = await _catalog(db)
    org = await make_org(db, await make_provider(db), name="Reactor Design")
    project = await make_project(db, org, name="Core Design")
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    manager = await make_role(db, org=org, name="Program Manager")
    await make_role_permission(db, manager, catalog["project:update"])
    await make_role_permission(db, manager, catalog["project:read"])
    reviewer = await make_role(db, project=project, name="SME Reviewer")
    await make_role_permission(db, reviewer, catalog["artifact:read"])
    await grant_org_role(db, org, bob, manager)
    await grant_project_role(db, project, bob, reviewer)

    orgs = client_as(monkeypatch, username="bob", role="user").get("/api/auth/me").json()["organizations"]

    assert len(orgs) == 1
    entry = orgs[0]
    assert (entry["id"], entry["name"], entry["is_admin"]) == (str(org.id), "Reactor Design", False)
    assert [(r["name"], r["is_admin"], _perms(r)) for r in entry["roles"]] == [
        ("Program Manager", False, ["project:read", "project:update"])
    ]
    assert [(p["id"], p["name"]) for p in entry["projects"]] == [(str(project.id), "Core Design")]
    assert [(r["name"], _perms(r)) for r in entry["projects"][0]["roles"]] == [("SME Reviewer", ["artifact:read"])]
    assert set(entry["roles"][0]) == {"id", "name", "is_admin", "permissions"}


async def test_an_org_admin_is_marked_and_the_admin_role_lists_the_whole_catalog(monkeypatch, wire_db_session):
    db = wire_db_session
    await _catalog(db)
    org = await make_org(db, await make_provider(db))
    alice = await make_user(db, "alice")
    await make_member(db, org, alice)
    await grant_org_role(db, org, alice, await make_role(db, org=org, name="Admin"))

    entry = client_as(monkeypatch, username="alice", role="user").get("/api/auth/me").json()["organizations"][0]

    assert entry["is_admin"] is True
    assert [(r["name"], r["is_admin"]) for r in entry["roles"]] == [("Admin", True)]
    assert _perms(entry["roles"][0]) == ["artifact:read", "project:read", "project:update"]


async def test_a_member_with_no_roles_has_empty_lists(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await make_org(db, await make_provider(db))
    await make_project(db, org)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)

    entry = client_as(monkeypatch, username="bob", role="user").get("/api/auth/me").json()["organizations"][0]
    assert (entry["is_admin"], entry["roles"], entry["projects"]) == (False, [], [])


async def test_orgs_projects_and_roles_are_sorted_by_name(monkeypatch, wire_db_session):
    db = wire_db_session
    provider = await make_provider(db)
    bob = await make_user(db, "bob")
    zeta, alpha = await make_org(db, provider, name="Zeta"), await make_org(db, provider, name="Alpha")
    for org in (zeta, alpha):
        await make_member(db, org, bob)
    second, first = await make_project(db, alpha, name="Second"), await make_project(db, alpha, name="First")
    for project in (second, first):
        for name in ("Reviewer", "Engineer"):
            await grant_project_role(db, project, bob, await make_role(db, project=project, name=name))

    orgs = client_as(monkeypatch, username="bob", role="user").get("/api/auth/me").json()["organizations"]
    assert [o["name"] for o in orgs] == ["Alpha", "Zeta"]
    assert [p["name"] for p in orgs[0]["projects"]] == ["First", "Second"]
    assert [r["name"] for r in orgs[0]["projects"][0]["roles"]] == ["Engineer", "Reviewer"]


async def test_a_deactivated_user_sees_no_organizations(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await make_org(db, await make_provider(db))
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    client = client_as(monkeypatch, username="bob", role="user")
    assert len(client.get("/api/auth/me").json()["organizations"]) == 1

    bob.is_active = False
    await db.commit()
    assert client.get("/api/auth/me").json()["organizations"] == []


@pytest.mark.parametrize("size", [1, 4])
async def test_the_query_count_doesnt_grow_with_memberships(monkeypatch, wire_db_session, size):
    """One query each for the user, memberships, org grants, project grants, the roles'
    permissions and the catalog, however many organizations, projects and roles."""
    db = wire_db_session
    catalog = await _catalog(db)
    provider = await make_provider(db)
    bob = await make_user(db, "bob")
    for i in range(size):
        org = await make_org(db, provider, name=f"Org {i}")
        await make_member(db, org, bob)
        await grant_org_role(db, org, bob, await make_role(db, org=org, name="Admin"))
        role = await make_role(db, org=org, name="Engineer")
        await make_role_permission(db, role, catalog["project:read"])
        await grant_org_role(db, org, bob, role)
        for j in range(size):
            project = await make_project(db, org, name=f"Project {j}")
            await grant_project_role(db, project, bob, role)

    statements: list[str] = []

    def _count(conn, cursor, statement, *args):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    engine = db.bind.sync_engine
    event.listen(engine, "before_cursor_execute", _count)
    try:
        body = client_as(monkeypatch, username="bob", role="user").get("/api/auth/me").json()
    finally:
        event.remove(engine, "before_cursor_execute", _count)

    assert len(body["organizations"]) == size
    # The listener sees the route's queries (so this isn't passing on an empty list), and
    # there are no more of them for four organizations than for one
    assert 4 <= len(statements) <= 6, statements


async def test_a_project_grant_outside_the_users_orgs_is_left_out(monkeypatch, wire_db_session):
    """The routes can't create one (a project grant needs membership, and removal is
    refused while one exists), but a row written by hand is ignored, not shown under an
    organization the user doesn't belong to."""
    db = wire_db_session
    provider = await make_provider(db)
    mine = await make_org(db, provider, name="Mine")
    other = await make_org(db, provider, name="Other")
    project = await make_project(db, other)
    bob = await make_user(db, "bob")
    await make_member(db, mine, bob)
    await grant_project_role(db, project, bob, await make_role(db, project=project))

    orgs = client_as(monkeypatch, username="bob", role="user").get("/api/auth/me").json()["organizations"]
    assert [(o["name"], o["projects"]) for o in orgs] == [("Mine", [])]
