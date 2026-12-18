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

"""Role grants: PUT/DELETE /api/organizations/{org_id}/members/{user_id}/roles/{role_id},
PUT/DELETE /api/projects/{project_id}/members/{user_id}/roles/{role_id}, and the member
lists that show them.

A grant's path is its table's key. PUT and DELETE are idempotent. Writes need the
platform admin role.
"""

from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.db.models import OrganizationUserRole, ProjectUserRole
from app.services import rbac
from tests.rbac_factories import (
    client_as,
    grant_org_role,
    grant_project_role,
    make_member,
    make_org,
    make_project,
    make_provider,
    make_role,
    make_user,
)


async def _setup(db):
    """An organization with a project, a member, an org role, a project role and the
    Admin role."""
    org = await make_org(db, await make_provider(db))
    project = await make_project(db, org)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    return {
        "org": org,
        "project": project,
        "bob": bob,
        "org_role": await make_role(db, org=org, name="Program Manager"),
        "project_role": await make_role(db, project=project, name="SME Reviewer"),
        "admin_role": await make_role(db, org=org, name="Admin"),
    }


def _admin(monkeypatch) -> TestClient:
    return client_as(monkeypatch, username="root", role="admin")


def _org_grant(s, role_key="org_role", user_key="bob") -> str:
    return f"/api/organizations/{s['org'].id}/members/{s[user_key].id}/roles/{s[role_key].id}"


def _project_grant(s, role_key="project_role", user_key="bob") -> str:
    return f"/api/projects/{s['project'].id}/members/{s[user_key].id}/roles/{s[role_key].id}"


def _member_roles(client, org_id, username) -> list[str]:
    members = client.get(f"/api/organizations/{org_id}/members").json()["members"]
    return [r["name"] for m in members if m["username"] == username for r in m["roles"]]


def _project_members(client, project_id) -> dict[str, list[str]]:
    members = client.get(f"/api/projects/{project_id}/members").json()["members"]
    return {m["username"]: [r["name"] for r in m["roles"]] for m in members}


# --------------------------------------------------------------------------- #
# Authentication and the admin gate
# --------------------------------------------------------------------------- #


async def test_unauthenticated_gets_401(wire_db_session):
    from app.main import app

    s = await _setup(wire_db_session)
    client = TestClient(app)
    assert client.put(_org_grant(s)).status_code == 401
    assert client.put(_project_grant(s)).status_code == 401
    assert client.get(f"/api/projects/{s['project'].id}/members").status_code == 401


async def test_non_admin_cannot_grant_or_revoke(monkeypatch, wire_db_session):
    s = await _setup(wire_db_session)
    client = client_as(monkeypatch, username="bob", role="user")

    for path in (_org_grant(s), _project_grant(s)):
        assert client.put(path).status_code == 403, path
        assert client.delete(path).status_code == 403, path


# --------------------------------------------------------------------------- #
# Organization grants
# --------------------------------------------------------------------------- #


async def test_an_org_role_is_granted_and_revoked_idempotently(monkeypatch, wire_db_session):
    s = await _setup(wire_db_session)
    client = _admin(monkeypatch)

    assert client.put(_org_grant(s)).status_code == 204
    assert client.put(_org_grant(s)).status_code == 204
    assert _member_roles(client, s["org"].id, "bob") == ["Program Manager"]

    assert client.delete(_org_grant(s)).status_code == 204
    assert client.delete(_org_grant(s)).status_code == 204
    assert _member_roles(client, s["org"].id, "bob") == []


async def test_the_member_list_shows_roles_sorted_and_marks_admin(monkeypatch, wire_db_session):
    s = await _setup(wire_db_session)
    client = _admin(monkeypatch)
    client.put(_org_grant(s, "org_role"))
    client.put(_org_grant(s, "admin_role"))

    members = client.get(f"/api/organizations/{s['org'].id}/members").json()["members"]
    roles = members[0]["roles"]
    assert [(r["name"], r["is_admin"]) for r in roles] == [("Admin", True), ("Program Manager", False)]
    assert set(roles[0]) == {"id", "name", "is_admin"}


async def test_a_new_member_has_no_roles(monkeypatch, wire_db_session):
    db = wire_db_session
    s = await _setup(db)
    carol = await make_user(db, "carol")

    body = _admin(monkeypatch).post(f"/api/organizations/{s['org'].id}/members", json={"user_id": str(carol.id)}).json()
    assert body["roles"] == []


async def test_org_grants_need_a_member_and_one_of_the_orgs_own_roles(monkeypatch, wire_db_session):
    db = wire_db_session
    s = await _setup(db)
    s["eve"] = await make_user(db, "eve")
    other = await make_org(db, await make_provider(db), name="Fuel Cycle")
    s["other_role"] = await make_role(db, org=other)
    client = _admin(monkeypatch)

    resp = client.put(_org_grant(s, user_key="eve"))
    assert (resp.status_code, resp.json()["detail"]) == (404, rbac.MEMBER_NOT_FOUND)
    for role_key in ("project_role", "other_role"):
        resp = client.put(_org_grant(s, role_key))
        assert (resp.status_code, resp.json()["detail"]) == (422, rbac.NOT_AN_ORG_ROLE), role_key

    missing = uuid.uuid4()
    resp = client.put(f"/api/organizations/{missing}/members/{s['bob'].id}/roles/{s['org_role'].id}")
    assert (resp.status_code, resp.json()["detail"]) == (404, rbac.ORG_NOT_FOUND)
    resp = client.put(f"/api/organizations/{s['org'].id}/members/{s['bob'].id}/roles/{missing}")
    assert (resp.status_code, resp.json()["detail"]) == (404, rbac.ROLE_NOT_FOUND)


async def test_revoking_an_org_role_checks_what_the_path_names(monkeypatch, wire_db_session):
    db = wire_db_session
    s = await _setup(db)
    s["eve"] = await make_user(db, "eve")
    client = _admin(monkeypatch)
    missing = uuid.uuid4()

    resp = client.delete(_org_grant(s, user_key="eve"))
    assert (resp.status_code, resp.json()["detail"]) == (404, rbac.MEMBER_NOT_FOUND)
    resp = client.delete(f"/api/organizations/{s['org'].id}/members/{s['bob'].id}/roles/{missing}")
    assert (resp.status_code, resp.json()["detail"]) == (404, rbac.ROLE_NOT_FOUND)
    resp = client.delete(f"/api/organizations/{missing}/members/{s['bob'].id}/roles/{s['org_role'].id}")
    assert (resp.status_code, resp.json()["detail"]) == (404, rbac.ORG_NOT_FOUND)


# --------------------------------------------------------------------------- #
# Project grants
# --------------------------------------------------------------------------- #


async def test_a_project_role_is_granted_and_revoked_idempotently(monkeypatch, wire_db_session):
    s = await _setup(wire_db_session)
    client = _admin(monkeypatch)

    assert client.put(_project_grant(s)).status_code == 204
    assert client.put(_project_grant(s)).status_code == 204
    assert _project_members(client, s["project"].id) == {"bob": ["SME Reviewer"]}

    assert client.delete(_project_grant(s)).status_code == 204
    assert client.delete(_project_grant(s)).status_code == 204
    # A user with no role left in the project isn't one of its members
    assert _project_members(client, s["project"].id) == {}


async def test_an_org_defined_role_can_be_granted_in_its_projects(monkeypatch, wire_db_session):
    s = await _setup(wire_db_session)
    client = _admin(monkeypatch)

    assert client.put(_project_grant(s, "org_role")).status_code == 204
    assert client.put(_project_grant(s, "project_role")).status_code == 204
    assert _project_members(client, s["project"].id) == {"bob": ["Program Manager", "SME Reviewer"]}
    # A project grant of an org-defined role doesn't make it an org grant
    assert _member_roles(client, s["org"].id, "bob") == []


async def test_the_admin_role_isnt_granted_in_a_project(monkeypatch, wire_db_session):
    s = await _setup(wire_db_session)

    resp = _admin(monkeypatch).put(_project_grant(s, "admin_role"))
    assert (resp.status_code, resp.json()["detail"]) == (422, rbac.ADMIN_NOT_A_PROJECT_GRANT)


async def test_project_grants_need_an_org_member_and_a_role_of_this_project_or_org(monkeypatch, wire_db_session):
    db = wire_db_session
    s = await _setup(db)
    s["eve"] = await make_user(db, "eve")
    other_project = await make_project(db, s["org"], name="Fuel Qualification")
    s["other_project_role"] = await make_role(db, project=other_project)
    other_org = await make_org(db, await make_provider(db), name="Fuel Cycle")
    s["other_org_role"] = await make_role(db, org=other_org)
    client = _admin(monkeypatch)

    resp = client.put(_project_grant(s, user_key="eve"))
    assert (resp.status_code, resp.json()["detail"]) == (422, rbac.NOT_AN_ORG_MEMBER)
    for role_key in ("other_project_role", "other_org_role"):
        resp = client.put(_project_grant(s, role_key))
        assert (resp.status_code, resp.json()["detail"]) == (422, rbac.NOT_A_PROJECT_ROLE), role_key


@pytest.mark.parametrize("method", ["put", "delete"])
async def test_project_grant_paths_naming_nothing_are_404(monkeypatch, wire_db_session, method):
    s = await _setup(wire_db_session)
    client = _admin(monkeypatch)
    missing = uuid.uuid4()
    p, u, r = s["project"].id, s["bob"].id, s["project_role"].id

    for path, detail in (
        (f"/api/projects/{missing}/members/{u}/roles/{r}", rbac.PROJECT_NOT_FOUND),
        (f"/api/projects/{p}/members/{missing}/roles/{r}", rbac.USER_NOT_FOUND),
        (f"/api/projects/{p}/members/{u}/roles/{missing}", rbac.ROLE_NOT_FOUND),
    ):
        resp = getattr(client, method)(path)
        assert (resp.status_code, resp.json()["detail"]) == (404, detail), path


async def test_project_members_are_visible_to_whoever_sees_the_project(monkeypatch, wire_db_session):
    db = wire_db_session
    s = await _setup(db)
    await grant_project_role(db, s["project"], s["bob"], s["project_role"])
    carol = await make_user(db, "carol")
    await make_member(db, s["org"], carol)

    bob = client_as(monkeypatch, username="bob", role="user")
    assert _project_members(bob, s["project"].id) == {"bob": ["SME Reviewer"]}

    carol_client = client_as(monkeypatch, username="carol", role="user")
    resp = carol_client.get(f"/api/projects/{s['project'].id}/members")
    assert (resp.status_code, resp.json()["detail"]) == (404, rbac.PROJECT_NOT_FOUND)


# --------------------------------------------------------------------------- #
# What grants block
# --------------------------------------------------------------------------- #


async def test_a_member_with_a_project_role_cant_be_removed(monkeypatch, wire_db_session):
    s = await _setup(wire_db_session)
    client = _admin(monkeypatch)
    client.put(_project_grant(s))
    member = f"/api/organizations/{s['org'].id}/members/{s['bob'].id}"

    resp = client.delete(member)
    assert (resp.status_code, resp.json()["detail"]) == (409, rbac.MEMBER_IN_USE)

    client.delete(_project_grant(s))
    assert client.delete(member).status_code == 204


async def test_a_project_role_in_another_org_doesnt_block_removal(monkeypatch, wire_db_session):
    db = wire_db_session
    s = await _setup(db)
    other = await make_org(db, await make_provider(db), name="Fuel Cycle")
    await make_member(db, other, s["bob"])
    other_project = await make_project(db, other, name="Other")
    await grant_project_role(db, other_project, s["bob"], await make_role(db, project=other_project))

    assert _admin(monkeypatch).delete(f"/api/organizations/{s['org'].id}/members/{s['bob'].id}").status_code == 204


@pytest.mark.parametrize("scope", ["org", "project"])
async def test_a_granted_role_cant_be_deleted(monkeypatch, wire_db_session, scope):
    s = await _setup(wire_db_session)
    client = _admin(monkeypatch)
    role_key = "org_role" if scope == "org" else "project_role"
    client.put(_org_grant(s, role_key) if scope == "org" else _project_grant(s, role_key))

    resp = client.delete(f"/api/roles/{s[role_key].id}")
    assert (resp.status_code, resp.json()["detail"]) == (409, rbac.ROLE_IN_USE)


# --------------------------------------------------------------------------- #
# Races
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize("scope", ["org", "project"])
async def test_a_grant_another_request_wrote_first_counts_as_done(wire_db_session, scope):
    """Two concurrent grants of the same role: the second insert breaks the primary key,
    and since the grant exists, that's success, not a 409."""
    db = wire_db_session
    s = await _setup(db)
    if scope == "org":
        await grant_org_role(db, s["org"], s["bob"], s["org_role"])
        row = OrganizationUserRole(
            role_id=s["org_role"].id,
            organization_users_organization_id=s["org"].id,
            organization_users_user_id=s["bob"].id,
        )
        await rbac._insert_grant(db, row, rbac._ORG_GRANT_PK)
    else:
        await grant_project_role(db, s["project"], s["bob"], s["project_role"])
        row = ProjectUserRole(project_id=s["project"].id, user_id=s["bob"].id, role_id=s["project_role"].id)
        await rbac._insert_grant(db, row, rbac._PROJECT_GRANT_PK)


async def test_another_integrity_error_on_a_grant_propagates(wire_db_session):
    db = wire_db_session
    await db.execute(text("PRAGMA foreign_keys=ON"))
    s = await _setup(db)
    row = ProjectUserRole(project_id=s["project"].id, user_id=s["bob"].id, role_id=uuid.uuid4())

    with pytest.raises(IntegrityError):
        await rbac._insert_grant(db, row, rbac._PROJECT_GRANT_PK)
