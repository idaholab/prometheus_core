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

"""Roles: /api/organizations/{org_id}/roles, /api/projects/{project_id}/roles,
/api/roles/{role_id} and /api/roles/{role_id}/permissions.

Reads are open to whoever can see the role's organization or project; a role the
caller can't see answers 404. Writes need the platform admin role.
"""

from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text

from app.db.models import Group, ProjectGroupRole, Role, RolePermission, User
from app.services import rbac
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


async def _org(db, name: str = "Reactor Design"):
    return await make_org(db, await make_provider(db), name=name)


async def _catalog(db):
    """``read`` and ``update`` on ``project``, and ``read`` on ``workflow``."""
    project = await make_resource(db, "project")
    workflow = await make_resource(db, "workflow")
    read = await make_action(db, "read")
    update = await make_action(db, "update")
    return {
        "project:read": await make_permission(db, project, read),
        "project:update": await make_permission(db, project, update),
        "workflow:read": await make_permission(db, workflow, read),
    }


def _admin(monkeypatch) -> TestClient:
    return client_as(monkeypatch, username="root", role="admin")


async def _member_client(monkeypatch, db, org) -> TestClient:
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    return client_as(monkeypatch, username="bob", role="user")


async def _enforce_foreign_keys(db) -> None:
    """SQLite enforces foreign keys only with this pragma; Postgres always does."""
    await db.execute(text("PRAGMA foreign_keys=ON"))


# --------------------------------------------------------------------------- #
# Authentication and the admin gate
# --------------------------------------------------------------------------- #


async def test_unauthenticated_gets_401(wire_db_session):
    from app.main import app

    org = await _org(wire_db_session)
    project = await make_project(wire_db_session, org)
    role = await make_role(wire_db_session, org=org)
    client = TestClient(app)
    for path in (
        f"/api/organizations/{org.id}/roles",
        f"/api/projects/{project.id}/roles",
        f"/api/roles/{role.id}",
        f"/api/roles/{role.id}/permissions",
    ):
        assert client.get(path).status_code == 401, path


async def test_non_admin_cannot_write(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    project = await make_project(db, org)
    role = await make_role(db, org=org)
    client = await _member_client(monkeypatch, db, org)

    assert client.post(f"/api/organizations/{org.id}/roles", json={"name": "X"}).status_code == 403
    assert client.post(f"/api/projects/{project.id}/roles", json={"name": "X"}).status_code == 403
    assert client.patch(f"/api/roles/{role.id}", json={"name": "Y"}).status_code == 403
    assert client.delete(f"/api/roles/{role.id}").status_code == 403
    assert client.put(f"/api/roles/{role.id}/permissions", json={"permission_ids": []}).status_code == 403


# --------------------------------------------------------------------------- #
# Create and read
# --------------------------------------------------------------------------- #


async def test_admin_creates_and_reads_an_organization_role(monkeypatch, wire_db_session):
    org = await _org(wire_db_session)
    client = _admin(monkeypatch)

    resp = client.post(
        f"/api/organizations/{org.id}/roles", json={"name": "  Design Engineer ", "description": "Designs cores"}
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["name"] == "Design Engineer"
    assert body["description"] == "Designs cores"
    assert body["organization_id"] == str(org.id)
    assert body["project_id"] is None
    assert body["is_admin"] is False
    assert set(body) == {"id", "organization_id", "project_id", "name", "description", "is_admin", "created_at"}

    assert client.get(f"/api/roles/{body['id']}").json() == body
    assert client.get(f"/api/roles/{body['id']}/permissions").json() == {"permissions": []}


async def test_admin_creates_a_project_role(monkeypatch, wire_db_session):
    org = await _org(wire_db_session)
    project = await make_project(wire_db_session, org)
    client = _admin(monkeypatch)

    resp = client.post(f"/api/projects/{project.id}/roles", json={"name": "SME Reviewer"})
    assert resp.status_code == 201
    body = resp.json()
    assert body["project_id"] == str(project.id)
    assert body["organization_id"] is None


async def test_creating_in_a_missing_scope_is_a_404(monkeypatch, wire_db_session):
    client = _admin(monkeypatch)
    missing = uuid.uuid4()

    resp = client.post(f"/api/organizations/{missing}/roles", json={"name": "X"})
    assert (resp.status_code, resp.json()["detail"]) == (404, rbac.ORG_NOT_FOUND)
    resp = client.post(f"/api/projects/{missing}/roles", json={"name": "X"})
    assert (resp.status_code, resp.json()["detail"]) == (404, rbac.PROJECT_NOT_FOUND)


async def test_lists_are_sorted_and_keep_org_and_project_roles_apart(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    project = await make_project(db, org)
    await make_role(db, org=org, name="Program Manager")
    await make_role(db, org=org, name="Agent Developer")
    await make_role(db, project=project, name="SME Reviewer")
    client = _admin(monkeypatch)

    org_roles = client.get(f"/api/organizations/{org.id}/roles").json()["roles"]
    assert [r["name"] for r in org_roles] == ["Agent Developer", "Program Manager"]
    project_roles = client.get(f"/api/projects/{project.id}/roles").json()["roles"]
    assert [r["name"] for r in project_roles] == ["SME Reviewer"]


# --------------------------------------------------------------------------- #
# Visibility
# --------------------------------------------------------------------------- #


async def test_members_read_their_organizations_and_projects_roles(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    project = await make_project(db, org)
    org_role = await make_role(db, org=org)
    project_role = await make_role(db, project=project)
    client = await _member_client(monkeypatch, db, org)
    # A project's roles are visible to whoever can see the project
    bob = await db.scalar(select(User).where(User.username == "bob"))
    await grant_project_role(db, project, bob, project_role)

    assert client.get(f"/api/organizations/{org.id}/roles").status_code == 200
    assert client.get(f"/api/projects/{project.id}/roles").status_code == 200
    for role in (org_role, project_role):
        assert client.get(f"/api/roles/{role.id}").status_code == 200
        assert client.get(f"/api/roles/{role.id}/permissions").status_code == 200


async def test_non_members_get_404_for_everything(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    other = await _org(db, "Fuel Cycle")
    project = await make_project(db, org)
    org_role = await make_role(db, org=org)
    project_role = await make_role(db, project=project)
    client = await _member_client(monkeypatch, db, other)

    resp = client.get(f"/api/organizations/{org.id}/roles")
    assert (resp.status_code, resp.json()["detail"]) == (404, rbac.ORG_NOT_FOUND)
    resp = client.get(f"/api/projects/{project.id}/roles")
    assert (resp.status_code, resp.json()["detail"]) == (404, rbac.PROJECT_NOT_FOUND)
    for role in (org_role, project_role):
        for path in (f"/api/roles/{role.id}", f"/api/roles/{role.id}/permissions"):
            resp = client.get(path)
            assert (resp.status_code, resp.json()["detail"]) == (404, rbac.ROLE_NOT_FOUND), path


async def test_a_missing_role_reads_like_a_hidden_one(monkeypatch, wire_db_session):
    client = _admin(monkeypatch)
    missing = uuid.uuid4()
    for method, path in (
        ("get", f"/api/roles/{missing}"),
        ("patch", f"/api/roles/{missing}"),
        ("delete", f"/api/roles/{missing}"),
        ("get", f"/api/roles/{missing}/permissions"),
    ):
        kwargs = {"json": {"name": "X"}} if method == "patch" else {}
        resp = getattr(client, method)(path, **kwargs)
        assert (resp.status_code, resp.json()["detail"]) == (404, rbac.ROLE_NOT_FOUND), (method, path)
    resp = client.put(f"/api/roles/{missing}/permissions", json={"permission_ids": []})
    assert resp.status_code == 404


@pytest.mark.parametrize("role", ["admin", "user"])
async def test_a_role_with_no_scope_is_visible_to_admins_only(monkeypatch, wire_db_session, role):
    """The routes never create one, but a row written by hand is still handled."""
    db = wire_db_session
    stray = await make_role(db)
    await make_user(db, "bob")
    client = client_as(monkeypatch, username="bob", role=role)

    assert client.get(f"/api/roles/{stray.id}").status_code == (200 if role == "admin" else 404)


# --------------------------------------------------------------------------- #
# Unique names
# --------------------------------------------------------------------------- #


async def test_a_name_is_unique_within_its_scope_only(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    other = await _org(db, "Fuel Cycle")
    project = await make_project(db, org)
    await make_role(db, org=org, name="Design Engineer")
    await make_role(db, project=project, name="SME Reviewer")
    client = _admin(monkeypatch)

    resp = client.post(f"/api/organizations/{org.id}/roles", json={"name": "Design Engineer"})
    assert (resp.status_code, resp.json()["detail"]) == (409, rbac.ROLE_NAME_TAKEN)
    resp = client.post(f"/api/projects/{project.id}/roles", json={"name": "SME Reviewer"})
    assert (resp.status_code, resp.json()["detail"]) == (409, rbac.ROLE_NAME_TAKEN)

    # The same name in another organization, or in a project of the same organization
    assert client.post(f"/api/organizations/{other.id}/roles", json={"name": "Design Engineer"}).status_code == 201
    assert client.post(f"/api/projects/{project.id}/roles", json={"name": "Design Engineer"}).status_code == 201


@pytest.mark.parametrize("scope", ["org", "project"])
async def test_the_database_catches_a_raced_duplicate_name(monkeypatch, wire_db_session, scope):
    """The pre-check can miss a role another request is creating; the partial unique
    index still refuses the second one, and the answer is the same 409."""
    db = wire_db_session
    org = await _org(db)
    project = await make_project(db, org)
    await make_role(db, org=org if scope == "org" else None, project=project if scope == "project" else None)

    async def _not_taken(*args, **kwargs) -> bool:
        return False

    monkeypatch.setattr(rbac, "_role_name_taken", _not_taken)
    path = f"/api/organizations/{org.id}/roles" if scope == "org" else f"/api/projects/{project.id}/roles"
    resp = _admin(monkeypatch).post(path, json={"name": "Design Engineer"})
    assert (resp.status_code, resp.json()["detail"]) == (409, rbac.ROLE_NAME_TAKEN)


# --------------------------------------------------------------------------- #
# Update
# --------------------------------------------------------------------------- #


async def test_update_renames_and_clears_the_description(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    role = await make_role(db, org=org)
    client = _admin(monkeypatch)
    client.patch(f"/api/roles/{role.id}", json={"description": "Designs cores"})

    resp = client.patch(f"/api/roles/{role.id}", json={"name": "Senior Design Engineer", "description": None})
    assert resp.status_code == 200
    assert resp.json()["name"] == "Senior Design Engineer"
    assert resp.json()["description"] is None


async def test_update_keeps_the_scope_and_allows_its_own_name(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    project = await make_project(db, org)
    role = await make_role(db, org=org)
    client = _admin(monkeypatch)

    resp = client.patch(f"/api/roles/{role.id}", json={"name": "Design Engineer", "project_id": str(project.id)})
    assert resp.status_code == 200
    assert resp.json()["organization_id"] == str(org.id)
    assert resp.json()["project_id"] is None


async def test_update_refuses_a_taken_name_and_a_null_name(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    role = await make_role(db, org=org, name="Design Engineer")
    await make_role(db, org=org, name="Program Manager")
    client = _admin(monkeypatch)

    resp = client.patch(f"/api/roles/{role.id}", json={"name": "Program Manager"})
    assert (resp.status_code, resp.json()["detail"]) == (409, rbac.ROLE_NAME_TAKEN)
    resp = client.patch(f"/api/roles/{role.id}", json={"name": None})
    assert (resp.status_code, resp.json()["detail"]) == (422, rbac.ROLE_NAME_NOT_CLEARABLE)


# --------------------------------------------------------------------------- #
# Delete
# --------------------------------------------------------------------------- #


async def test_delete_removes_the_role_and_its_permissions(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    role = await make_role(db, org=org)
    catalog = await _catalog(db)
    await make_role_permission(db, role, catalog["project:read"])
    client = _admin(monkeypatch)

    assert client.delete(f"/api/roles/{role.id}").status_code == 204
    assert client.get(f"/api/roles/{role.id}").status_code == 404
    db.expire_all()
    assert await db.scalar(select(func.count()).select_from(RolePermission)) == 0


@pytest.mark.parametrize("holder", ["org_user", "project_user", "project_group"])
async def test_delete_is_refused_while_the_role_is_held(monkeypatch, wire_db_session, holder):
    db = wire_db_session
    org = await _org(db)
    project = await make_project(db, org)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    if holder == "org_user":
        role = await make_role(db, org=org)
        await grant_org_role(db, org, bob, role)
    elif holder == "project_user":
        role = await make_role(db, project=project)
        await grant_project_role(db, project, bob, role)
    else:
        role = await make_role(db, project=project)
        group = Group(organization_id=org.id, name="Designers")
        db.add(group)
        await db.commit()
        db.add(ProjectGroupRole(project_id=project.id, group_id=group.id, role_id=role.id))
        await db.commit()

    resp = _admin(monkeypatch).delete(f"/api/roles/{role.id}")
    assert (resp.status_code, resp.json()["detail"]) == (409, rbac.ROLE_IN_USE)
    assert await db.get(Role, role.id) is not None


async def test_a_grant_added_after_the_check_still_refuses_the_delete(monkeypatch, wire_db_session):
    """The pre-check can run before another request grants the role; the delete then
    breaks the grant's foreign key, and that's the same 409, not a 500."""
    db = wire_db_session
    await _enforce_foreign_keys(db)
    org = await _org(db)
    project = await make_project(db, org)
    bob = await make_user(db, "bob")
    role = await make_role(db, project=project)
    await grant_project_role(db, project, bob, role)

    async def _missed(*args, **kwargs) -> bool:
        return False

    monkeypatch.setattr(rbac, "_role_in_use", _missed)
    resp = _admin(monkeypatch).delete(f"/api/roles/{role.id}")
    assert (resp.status_code, resp.json()["detail"]) == (409, rbac.ROLE_IN_USE)


async def test_a_non_foreign_key_error_on_delete_is_not_a_409(monkeypatch, wire_db_session):
    from sqlalchemy.exc import IntegrityError

    db = wire_db_session
    org = await _org(db)
    role = await make_role(db, org=org)

    async def _flush_fails(*args, **kwargs):
        raise IntegrityError("DELETE", {}, Exception("CHECK constraint failed: something_else"))

    monkeypatch.setattr(db, "flush", _flush_fails)
    with pytest.raises(IntegrityError):
        await rbac.delete_role(db, role.id)


# --------------------------------------------------------------------------- #
# Permission sets
# --------------------------------------------------------------------------- #


async def test_put_replaces_the_whole_set(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    role = await make_role(db, org=org)
    catalog = await _catalog(db)
    client = _admin(monkeypatch)
    path = f"/api/roles/{role.id}/permissions"

    ids = [str(catalog["workflow:read"].id), str(catalog["project:read"].id), str(catalog["project:read"].id)]
    resp = client.put(path, json={"permission_ids": ids})
    assert resp.status_code == 200
    pairs = [(p["resource"]["name"], p["action"]["name"]) for p in resp.json()["permissions"]]
    assert pairs == [("project", "read"), ("workflow", "read")]
    assert client.get(path).json() == resp.json()

    resp = client.put(path, json={"permission_ids": [str(catalog["project:update"].id)]})
    assert [(p["resource"]["name"], p["action"]["name"]) for p in resp.json()["permissions"]] == [("project", "update")]

    assert client.put(path, json={"permission_ids": []}).json() == {"permissions": []}


async def test_put_is_safe_to_repeat(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    role = await make_role(db, org=org)
    catalog = await _catalog(db)
    client = _admin(monkeypatch)
    body = {"permission_ids": [str(catalog["project:read"].id)]}

    first = client.put(f"/api/roles/{role.id}/permissions", json=body).json()
    assert client.put(f"/api/roles/{role.id}/permissions", json=body).json() == first


async def test_put_with_an_unknown_permission_changes_nothing(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    role = await make_role(db, org=org)
    catalog = await _catalog(db)
    await make_role_permission(db, role, catalog["project:read"])
    client = _admin(monkeypatch)

    resp = client.put(
        f"/api/roles/{role.id}/permissions",
        json={"permission_ids": [str(catalog["workflow:read"].id), str(uuid.uuid4())]},
    )
    assert (resp.status_code, resp.json()["detail"]) == (422, rbac.UNKNOWN_PERMISSION)
    names = [p["resource"]["name"] for p in client.get(f"/api/roles/{role.id}/permissions").json()["permissions"]]
    assert names == ["project"]


async def test_a_raced_replacement_is_a_409(monkeypatch, wire_db_session):
    """Two replacements of the same role can both insert one permission; the second
    breaks the unique constraint, and that's a 409 the client can retry."""
    import sqlalchemy as sa

    db = wire_db_session
    org = await _org(db)
    role = await make_role(db, org=org)
    catalog = await _catalog(db)
    await make_role_permission(db, role, catalog["project:read"])

    # Simulate the other request's insert landing after this one's delete
    monkeypatch.setattr(rbac, "delete", lambda model: sa.delete(model).where(sa.false()))
    resp = _admin(monkeypatch).put(
        f"/api/roles/{role.id}/permissions", json={"permission_ids": [str(catalog["project:read"].id)]}
    )
    assert (resp.status_code, resp.json()["detail"]) == (409, rbac.ROLE_PERMISSIONS_CHANGED)


async def test_another_integrity_error_on_put_is_not_a_409(monkeypatch, wire_db_session):
    from sqlalchemy.exc import IntegrityError

    db = wire_db_session
    org = await _org(db)
    role = await make_role(db, org=org)

    async def _flush_fails(*args, **kwargs):
        raise IntegrityError("INSERT", {}, Exception("FOREIGN KEY constraint failed"))

    monkeypatch.setattr(db, "flush", _flush_fails)
    with pytest.raises(IntegrityError):
        await rbac.set_role_permissions(db, role.id, [])


# --------------------------------------------------------------------------- #
# The Admin role
# --------------------------------------------------------------------------- #


async def _org_via_api(monkeypatch, db) -> tuple[TestClient, str]:
    """An organization created through the API, so it has its Admin role."""
    provider = await make_provider(db)
    client = _admin(monkeypatch)
    resp = client.post("/api/organizations", json={"name": "Reactor Design", "oidc_provider_id": str(provider.id)})
    assert resp.status_code == 201
    return client, resp.json()["id"]


def _admin_role(client: TestClient, org_id: str) -> dict:
    roles = client.get(f"/api/organizations/{org_id}/roles").json()["roles"]
    admins = [role for role in roles if role["is_admin"]]
    assert len(admins) == 1
    return admins[0]


async def test_a_new_organization_has_one_admin_role(monkeypatch, wire_db_session):
    client, org_id = await _org_via_api(monkeypatch, wire_db_session)

    role = _admin_role(client, org_id)
    assert role["name"] == rbac.ADMIN_ROLE_NAME
    assert role["organization_id"] == org_id
    assert role["description"] == rbac.ADMIN_ROLE_DESCRIPTION


async def test_other_roles_are_not_admin(monkeypatch, wire_db_session):
    client, org_id = await _org_via_api(monkeypatch, wire_db_session)

    body = client.post(f"/api/organizations/{org_id}/roles", json={"name": "Design Engineer"}).json()
    assert body["is_admin"] is False


@pytest.mark.parametrize("name", ["Admin", "admin", "  ADMIN ", "aDmIn"])
async def test_the_admin_name_is_reserved_in_orgs_and_projects(monkeypatch, wire_db_session, name):
    db = wire_db_session
    client, org_id = await _org_via_api(monkeypatch, db)
    project = client.post(f"/api/organizations/{org_id}/projects", json={"name": "Core Design"}).json()

    for path in (f"/api/organizations/{org_id}/roles", f"/api/projects/{project['id']}/roles"):
        resp = client.post(path, json={"name": name})
        assert (resp.status_code, resp.json()["detail"]) == (422, rbac.ADMIN_NAME_RESERVED), path


async def test_no_role_can_be_renamed_to_admin(monkeypatch, wire_db_session):
    client, org_id = await _org_via_api(monkeypatch, wire_db_session)
    other = client.post(f"/api/organizations/{org_id}/roles", json={"name": "Design Engineer"}).json()

    resp = client.patch(f"/api/roles/{other['id']}", json={"name": "admin"})
    assert (resp.status_code, resp.json()["detail"]) == (422, rbac.ADMIN_NAME_RESERVED)


async def test_the_admin_role_keeps_its_name_but_its_description_can_change(monkeypatch, wire_db_session):
    client, org_id = await _org_via_api(monkeypatch, wire_db_session)
    admin = _admin_role(client, org_id)

    resp = client.patch(f"/api/roles/{admin['id']}", json={"name": "Owners"})
    assert (resp.status_code, resp.json()["detail"]) == (409, rbac.ADMIN_ROLE_NOT_RENAMABLE)
    # Re-sending its own name isn't a rename
    resp = client.patch(f"/api/roles/{admin['id']}", json={"name": "Admin", "description": "Org owners"})
    assert resp.status_code == 200
    assert resp.json()["description"] == "Org owners"
    assert resp.json()["is_admin"] is True


async def test_the_admin_role_cant_be_deleted(monkeypatch, wire_db_session):
    client, org_id = await _org_via_api(monkeypatch, wire_db_session)
    admin = _admin_role(client, org_id)

    resp = client.delete(f"/api/roles/{admin['id']}")
    assert (resp.status_code, resp.json()["detail"]) == (409, rbac.ADMIN_ROLE_NOT_DELETABLE)
    assert client.get(f"/api/roles/{admin['id']}").status_code == 200


async def test_the_admin_role_has_every_permission_and_they_cant_be_changed(monkeypatch, wire_db_session):
    db = wire_db_session
    catalog = await _catalog(db)
    client, org_id = await _org_via_api(monkeypatch, db)
    admin = _admin_role(client, org_id)

    perms = client.get(f"/api/roles/{admin['id']}/permissions").json()
    assert perms == client.get("/api/permissions").json()
    assert len(perms["permissions"]) == len(catalog)

    resp = client.put(f"/api/roles/{admin['id']}/permissions", json={"permission_ids": []})
    assert (resp.status_code, resp.json()["detail"]) == (409, rbac.ADMIN_ROLE_PERMISSIONS_FIXED)
    db.expire_all()
    assert await db.scalar(select(func.count()).select_from(RolePermission)) == 0


async def test_a_project_role_named_admin_by_hand_is_not_admin(wire_db_session):
    """Only an organization's own role can be its Admin role."""
    db = wire_db_session
    org = await _org(db)
    project = await make_project(db, org)
    role = await make_role(db, project=project, name="Admin")

    assert rbac.is_admin_role(role) is False


def test_replacing_or_deleting_locks_the_role_row():
    """Concurrent replacements of one role run one after the other because the role row
    is locked first. SQLite ignores row locks, so this checks the Postgres SQL."""
    from sqlalchemy.dialects import postgresql

    sql = str(rbac.lock_role_statement(uuid.uuid4()).compile(dialect=postgresql.dialect()))
    assert sql.rstrip().endswith("FOR UPDATE")


@pytest.mark.parametrize(
    "name",
    ["Admin", "admin", "ADMIN", "  Admin  ", "\tAdmin", "Admin\n", "Admins", "Ad min", "ADMİN", "Administrator"],
)
async def test_the_python_and_sql_admin_checks_agree(wire_db_session, name):
    """is_admin_role decides the Admin role in Python, and holds_org_admin in SQL, for
    project visibility. Rows written outside the API can hold any name, so the two must
    agree on every one."""
    db = wire_db_session
    org = await _org(db)
    role = await make_role(db, org=org, name=name)

    in_sql = await db.scalar(
        select(func.count()).select_from(Role).where(Role.id == role.id, rbac._is_admin_role_clause())
    )
    assert bool(in_sql) == rbac.is_admin_role(role), repr(name)
