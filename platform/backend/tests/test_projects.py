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

"""Projects: /api/organizations/{org_id}/projects and /api/projects/{project_id}.

Reads are open to members of the project's organization and platform admins; a project
the caller can't see answers 404. Writes need the platform admin role.
"""

from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient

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


async def _org(db, name: str = "Reactor Design"):
    return await make_org(db, await make_provider(db), name=name)


# --------------------------------------------------------------------------- #
# Authentication and the admin gate
# --------------------------------------------------------------------------- #


async def test_unauthenticated_gets_401(wire_db_session):
    from app.main import app

    org = await _org(wire_db_session)
    project = await make_project(wire_db_session, org)
    client = TestClient(app)
    assert client.get(f"/api/organizations/{org.id}/projects").status_code == 401
    assert client.get(f"/api/projects/{project.id}").status_code == 401


async def test_non_admin_cannot_write(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    project = await make_project(db, org)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    client = client_as(monkeypatch, username="bob", role="user")

    assert client.post(f"/api/organizations/{org.id}/projects", json={"name": "X"}).status_code == 403
    assert client.patch(f"/api/projects/{project.id}", json={"name": "Y"}).status_code == 403


# --------------------------------------------------------------------------- #
# Create and read
# --------------------------------------------------------------------------- #


async def test_admin_creates_and_reads_a_project(monkeypatch, wire_db_session):
    org = await _org(wire_db_session)
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.post(
        f"/api/organizations/{org.id}/projects",
        json={
            "name": "  Core Design ",
            "description": "Main design work",
            "metadata": {"phase": "concept"},
            "deeplynx_project_id": 11,
        },
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["name"] == "Core Design"
    assert body["organization_id"] == str(org.id)
    assert body["metadata"] == {"phase": "concept"}
    assert body["deeplynx_project_id"] == 11

    got = client.get(f"/api/projects/{body['id']}")
    assert got.status_code == 200
    assert got.json() == body


async def test_create_in_an_unknown_org_is_404(monkeypatch, wire_db_session):
    client = client_as(monkeypatch, username="root", role="admin")
    resp = client.post(f"/api/organizations/{uuid.uuid4()}/projects", json={"name": "X"})
    assert resp.status_code == 404
    assert resp.json()["detail"] == "Organization not found"


async def test_create_requires_a_name(monkeypatch, wire_db_session):
    org = await _org(wire_db_session)
    client = client_as(monkeypatch, username="root", role="admin")
    for body in ({}, {"name": ""}, {"name": "   "}):
        assert client.post(f"/api/organizations/{org.id}/projects", json=body).status_code == 422


async def test_unknown_project_is_404(monkeypatch, wire_db_session):
    client = client_as(monkeypatch, username="root", role="admin")
    missing = uuid.uuid4()
    assert client.get(f"/api/projects/{missing}").status_code == 404
    assert client.patch(f"/api/projects/{missing}", json={"name": "X"}).status_code == 404


# --------------------------------------------------------------------------- #
# Uniqueness
# --------------------------------------------------------------------------- #


async def test_a_duplicate_name_in_the_same_org_conflicts(monkeypatch, wire_db_session):
    org = await _org(wire_db_session)
    await make_project(wire_db_session, org, name="Core")
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.post(f"/api/organizations/{org.id}/projects", json={"name": "Core"})
    assert resp.status_code == 409
    assert resp.json()["detail"] == "Another project in this organization already has this name"


async def test_the_same_name_in_another_org_is_fine(monkeypatch, wire_db_session):
    org_a = await _org(wire_db_session, "A")
    org_b = await _org(wire_db_session, "B")
    await make_project(wire_db_session, org_a, name="Core")
    client = client_as(monkeypatch, username="root", role="admin")
    assert client.post(f"/api/organizations/{org_b.id}/projects", json={"name": "Core"}).status_code == 201


async def test_a_duplicate_deeplynx_id_conflicts(monkeypatch, wire_db_session):
    org = await _org(wire_db_session)
    await make_project(wire_db_session, org, name="A", deeplynx_project_id=11)
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.post(f"/api/organizations/{org.id}/projects", json={"name": "B", "deeplynx_project_id": 11})
    assert resp.status_code == 409
    assert resp.json()["detail"] == "Another project already uses this DeepLynx project id"


async def test_renaming_to_a_taken_name_conflicts_but_keeping_your_own_doesnt(monkeypatch, wire_db_session):
    org = await _org(wire_db_session)
    await make_project(wire_db_session, org, name="A")
    project_b = await make_project(wire_db_session, org, name="B", deeplynx_project_id=2)
    client = client_as(monkeypatch, username="root", role="admin")

    assert client.patch(f"/api/projects/{project_b.id}", json={"name": "A"}).status_code == 409
    # Re-sending its own name and DeepLynx id is not a conflict
    assert (
        client.patch(f"/api/projects/{project_b.id}", json={"name": "B", "deeplynx_project_id": 2}).status_code == 200
    )


async def test_patching_to_another_projects_deeplynx_id_conflicts(monkeypatch, wire_db_session):
    org = await _org(wire_db_session)
    await make_project(wire_db_session, org, name="A", deeplynx_project_id=1)
    project_b = await make_project(wire_db_session, org, name="B")
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.patch(f"/api/projects/{project_b.id}", json={"deeplynx_project_id": 1})
    assert resp.status_code == 409
    assert resp.json()["detail"] == "Another project already uses this DeepLynx project id"


# --------------------------------------------------------------------------- #
# Partial updates
# --------------------------------------------------------------------------- #


async def test_patch_leaves_omitted_fields_alone_and_clears_only_explicit_nulls(monkeypatch, wire_db_session):
    org = await _org(wire_db_session)
    project = await make_project(
        wire_db_session, org, description="keep me", metadata_={"k": "v"}, deeplynx_project_id=5
    )
    client = client_as(monkeypatch, username="root", role="admin")

    body = client.patch(f"/api/projects/{project.id}", json={"name": "Renamed", "metadata": None}).json()
    assert body["name"] == "Renamed"
    assert body["metadata"] is None
    assert body["description"] == "keep me"
    assert body["deeplynx_project_id"] == 5


async def test_patch_refuses_to_clear_the_name(monkeypatch, wire_db_session):
    org = await _org(wire_db_session)
    project = await make_project(wire_db_session, org)
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.patch(f"/api/projects/{project.id}", json={"name": None})
    assert resp.status_code == 422
    assert resp.json()["detail"] == "name can't be cleared"


async def test_a_project_cannot_move_to_another_org(monkeypatch, wire_db_session):
    """The update model has no organization_id, so a sent one is ignored, not applied."""
    org_a = await _org(wire_db_session, "A")
    org_b = await _org(wire_db_session, "B")
    project = await make_project(wire_db_session, org_a)
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.patch(f"/api/projects/{project.id}", json={"organization_id": str(org_b.id)})
    assert resp.status_code == 200
    assert resp.json()["organization_id"] == str(org_a.id)


# --------------------------------------------------------------------------- #
# Visibility
# --------------------------------------------------------------------------- #


async def test_a_member_sees_only_the_projects_they_hold_a_role_in(monkeypatch, wire_db_session):
    """Belonging to the organization isn't enough to see its projects."""
    db = wire_db_session
    org = await _org(db)
    b = await make_project(db, org, name="B")
    a = await make_project(db, org, name="A")
    await make_project(db, org, name="C")
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    role = await make_role(db, org=org, name="Design Engineer")
    client = client_as(monkeypatch, username="bob", role="user")

    assert client.get(f"/api/organizations/{org.id}/projects").json()["projects"] == []
    assert client.get(f"/api/projects/{a.id}").status_code == 404

    await grant_project_role(db, b, bob, role)
    await grant_project_role(db, a, bob, role)
    listed = client.get(f"/api/organizations/{org.id}/projects").json()["projects"]
    assert [p["name"] for p in listed] == ["A", "B"]
    assert client.get(f"/api/projects/{a.id}").status_code == 200


async def test_the_orgs_admin_sees_every_project(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    project = await make_project(db, org)
    alice = await make_user(db, "alice")
    await make_member(db, org, alice)
    await grant_org_role(db, org, alice, await make_role(db, org=org, name="Admin"))
    client = client_as(monkeypatch, username="alice", role="user")

    assert [p["name"] for p in client.get(f"/api/organizations/{org.id}/projects").json()["projects"]] == [project.name]
    assert client.get(f"/api/projects/{project.id}").status_code == 200


async def test_an_ordinary_org_role_doesnt_reach_into_projects(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    project = await make_project(db, org)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    await grant_org_role(db, org, bob, await make_role(db, org=org, name="Project Creator"))
    client = client_as(monkeypatch, username="bob", role="user")

    assert client.get(f"/api/organizations/{org.id}/projects").json()["projects"] == []
    assert client.get(f"/api/projects/{project.id}").status_code == 404


async def test_a_non_member_gets_404_not_403(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    project = await make_project(db, org)
    await make_user(db, "eve")
    client = client_as(monkeypatch, username="eve", role="user")

    assert client.get(f"/api/organizations/{org.id}/projects").status_code == 404
    resp = client.get(f"/api/projects/{project.id}")
    assert resp.status_code == 404
    assert resp.json()["detail"] == "Project not found"


async def test_a_member_of_another_org_cant_read_the_project(monkeypatch, wire_db_session):
    """A project is checked against its own organization, not whatever the caller belongs to."""
    db = wire_db_session
    org_a = await _org(db, "A")
    org_b = await _org(db, "B")
    project = await make_project(db, org_a)
    bob = await make_user(db, "bob")
    await make_member(db, org_b, bob)
    client = client_as(monkeypatch, username="bob", role="user")

    assert client.get(f"/api/projects/{project.id}").status_code == 404


async def test_a_deactivated_member_loses_access(monkeypatch, wire_db_session):
    db = wire_db_session
    org = await _org(db)
    project = await make_project(db, org)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    await grant_project_role(db, project, bob, await make_role(db, project=project))
    client = client_as(monkeypatch, username="bob", role="user")
    assert client.get(f"/api/projects/{project.id}").status_code == 200

    bob.is_active = False
    await db.commit()
    assert client.get(f"/api/projects/{project.id}").status_code == 404


async def test_an_admin_sees_any_project(monkeypatch, wire_db_session):
    org = await _org(wire_db_session)
    project = await make_project(wire_db_session, org)
    client = client_as(monkeypatch, username="root", role="admin")
    assert client.get(f"/api/projects/{project.id}").status_code == 200
    assert len(client.get(f"/api/organizations/{org.id}/projects").json()["projects"]) == 1


# --------------------------------------------------------------------------- #
# DeepLynx id bounds
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize("bad", [0, -1, 2**63])
async def test_deeplynx_id_must_fit_a_bigint_and_be_positive(monkeypatch, wire_db_session, bad):
    org = await _org(wire_db_session)
    project = await make_project(wire_db_session, org)
    client = client_as(monkeypatch, username="root", role="admin")

    create = client.post(f"/api/organizations/{org.id}/projects", json={"name": "X", "deeplynx_project_id": bad})
    assert create.status_code == 422
    assert client.patch(f"/api/projects/{project.id}", json={"deeplynx_project_id": bad}).status_code == 422


def test_deeplynx_id_is_int64_in_requests_and_responses():
    from app.main import app

    schemas = app.openapi()["components"]["schemas"]
    for name in ("ProjectCreate", "ProjectUpdate", "ProjectOut"):
        field = schemas[name]["properties"]["deeplynx_project_id"]
        integer = next(option for option in field["anyOf"] if option.get("type") == "integer")
        assert integer["format"] == "int64", name


# --------------------------------------------------------------------------- #
# Documented 422 shapes
# --------------------------------------------------------------------------- #


def _documented_422(method: str, path: str) -> set[str]:
    from app.main import app

    schema = app.openapi()["paths"][path][method]["responses"]["422"]["content"]["application/json"]["schema"]
    return {ref["$ref"].rsplit("/", 1)[-1] for ref in schema.get("oneOf", [schema])}


async def test_post_documents_only_the_validation_422(monkeypatch, wire_db_session):
    """POST raises no 422 of its own (only NotFound and Conflict), so its one 422 is
    FastAPI's validation error, whose detail is a list. Documenting ErrorResponse too
    would describe a body the route can never return."""
    assert _documented_422("post", "/api/organizations/{org_id}/projects") == {"HTTPValidationError"}
    org = await _org(wire_db_session)
    client = client_as(monkeypatch, username="root", role="admin")

    malformed = client.post(f"/api/organizations/{org.id}/projects", json={})
    assert malformed.status_code == 422 and isinstance(malformed.json()["detail"], list)


async def test_patch_documents_and_returns_both_422_shapes(monkeypatch, wire_db_session):
    """PATCH raises its own 422 for clearing the name (detail is a string) and gets
    FastAPI's for a malformed body (detail is a list), so it documents both."""
    assert _documented_422("patch", "/api/projects/{project_id}") == {"ErrorResponse", "HTTPValidationError"}
    org = await _org(wire_db_session)
    project = await make_project(wire_db_session, org)
    client = client_as(monkeypatch, username="root", role="admin")

    own = client.patch(f"/api/projects/{project.id}", json={"name": None})
    assert own.status_code == 422 and isinstance(own.json()["detail"], str)
    malformed = client.patch(f"/api/projects/{project.id}", json={"deeplynx_project_id": 0})
    assert malformed.status_code == 422 and isinstance(malformed.json()["detail"], list)


def test_patch_docs_state_the_merge_patch_rule():
    from app.main import app

    spec = app.openapi()
    update = spec["components"]["schemas"]["ProjectUpdate"]
    assert update["examples"] == [{"name": "Core Design and Safety"}]
    assert "RFC 7396" in update["description"]
    assert "RFC 7396" in spec["paths"]["/api/projects/{project_id}"]["patch"]["description"]


# --------------------------------------------------------------------------- #
# Races past the pre-checks, caught in the SAVEPOINT
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    ("check", "fields", "detail"),
    [
        ("_project_name_taken", {"name": "A"}, "Another project in this organization already has this name"),
        (
            "_deeplynx_project_taken",
            {"name": "Other", "deeplynx_project_id": 7},
            "Another project already uses this DeepLynx project id",
        ),
    ],
)
async def test_a_raced_create_conflicts_with_the_right_message(monkeypatch, wire_db_session, check, fields, detail):
    """Two requests can both pass a pre-check before either commits; the unique
    constraint then fails in the SAVEPOINT, and each constraint keeps its own message."""
    from app.services import rbac

    db = wire_db_session
    org = await _org(db)
    await make_project(db, org, name="A", deeplynx_project_id=7)

    async def _not_taken(*args, **kwargs) -> bool:
        return False

    monkeypatch.setattr(rbac, check, _not_taken)
    with pytest.raises(rbac.Conflict) as exc:
        await rbac.create_project(db, org.id, **fields)
    assert exc.value.detail == detail


async def test_a_raced_update_keeps_earlier_writes_in_the_same_request(monkeypatch, wire_db_session):
    """The change is applied inside the SAVEPOINT, so a raced violation undoes only that
    update; the session stays usable and earlier writes survive."""
    from sqlalchemy import select

    from app.db.models import Project
    from app.services import rbac

    db = wire_db_session
    org = await _org(db)
    await make_project(db, org, name="A", deeplynx_project_id=7)
    target = await make_project(db, org, name="B")
    await rbac.create_project(db, org.id, name="Kept")

    async def _not_taken(*args, **kwargs) -> bool:
        return False

    monkeypatch.setattr(rbac, "_deeplynx_project_taken", _not_taken)
    with pytest.raises(rbac.Conflict):
        await rbac.update_project(db, target.id, {"deeplynx_project_id": 7})

    await rbac.create_project(db, org.id, name="After")
    await db.commit()
    names = sorted((await db.scalars(select(Project.name))).all())
    assert names == ["A", "After", "B", "Kept"]


# --------------------------------------------------------------------------- #
# CONTRACT.md examples match the wire
# --------------------------------------------------------------------------- #


def test_contract_timestamps_use_the_suffix_the_routes_send():
    """The routes serialize datetimes with Pydantic, which writes a UTC datetime as
    "...Z", not isoformat()'s "+00:00". A client matching a documented example exactly
    would fail on the real payload, so every timestamp in the organization and project
    examples must end the way the models write one.

    The suffix comes from serializing an aware UTC datetime, which is what Postgres
    returns for these DateTime(timezone=True) columns. The SQLite test engine drops the
    zone, so a timestamp read back from it would have no suffix and prove nothing."""
    import re
    import uuid
    from datetime import datetime, timezone
    from pathlib import Path

    from app.routers.organizations import MemberOut, OrganizationOut
    from app.routers.projects import ProjectOut
    from app.routers.roles import RoleOut

    utc = datetime(2026, 1, 1, tzinfo=timezone.utc)
    written = {
        ProjectOut(id=uuid.uuid4(), organization_id=uuid.uuid4(), name="x", created_at=utc).model_dump(mode="json")[
            "created_at"
        ],
        OrganizationOut(id=uuid.uuid4(), name="x", oidc_provider_id=uuid.uuid4(), created_at=utc).model_dump(
            mode="json"
        )["created_at"],
        MemberOut(user_id=uuid.uuid4(), username="x", joined_at=utc, roles=[]).model_dump(mode="json")["joined_at"],
        RoleOut(id=uuid.uuid4(), name="x", is_admin=False, created_at=utc).model_dump(mode="json")["created_at"],
    }
    assert all(value.endswith("Z") for value in written), written

    contract = (Path(__file__).resolve().parent.parent / "CONTRACT.md").read_text(encoding="utf-8")
    sections = contract[contract.index("## Organizations") : contract.index("## Workflows")]
    documented = re.findall(r'"(?:created_at|joined_at)": "([^"]+)"', sections)
    assert len(documented) == 5, documented
    for value in documented:
        assert value.endswith("Z"), f"{value} doesn't end in Z, as the models write it"
