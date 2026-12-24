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

"""Organizations and members: /api/organizations (PPLT-535).

Reads are open to members and platform admins; an organization the caller can't see
answers 404. Writes need the platform admin role.
"""

from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient

from tests.rbac_factories import client_as, make_member, make_org, make_provider, make_user


# --------------------------------------------------------------------------- #
# Authentication and the admin gate
# --------------------------------------------------------------------------- #


def test_unauthenticated_gets_401(wire_db_session):
    from app.main import app

    client = TestClient(app)
    assert client.get("/api/organizations").status_code == 401
    assert client.post("/api/organizations", json={}).status_code == 401


async def test_non_admin_cannot_write(monkeypatch, wire_db_session):
    db = wire_db_session
    provider = await make_provider(db)
    org = await make_org(db, provider)
    user = await make_user(db, "bob")
    await make_member(db, org, user)
    client = client_as(monkeypatch, username="bob", role="user")

    assert (
        client.post("/api/organizations", json={"name": "X", "oidc_provider_id": str(provider.id)}).status_code == 403
    )
    assert client.patch(f"/api/organizations/{org.id}", json={"name": "Y"}).status_code == 403
    assert client.post(f"/api/organizations/{org.id}/members", json={"user_id": str(user.id)}).status_code == 403
    assert client.delete(f"/api/organizations/{org.id}/members/{user.id}").status_code == 403


# --------------------------------------------------------------------------- #
# Create, read, update
# --------------------------------------------------------------------------- #


async def test_admin_creates_and_reads_an_organization(monkeypatch, wire_db_session):
    provider = await make_provider(wire_db_session)
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.post(
        "/api/organizations",
        json={
            "name": "  Reactor Design ",
            "oidc_provider_id": str(provider.id),
            "description": "Core team",
            "metadata": {"site": "Example Site"},
            "deeplynx_organization_id": 7,
        },
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["name"] == "Reactor Design"
    assert body["metadata"] == {"site": "Example Site"}
    assert body["deeplynx_organization_id"] == 7

    got = client.get(f"/api/organizations/{body['id']}")
    assert got.status_code == 200
    assert got.json() == body


async def test_create_rejects_unknown_provider(monkeypatch, wire_db_session):
    client = client_as(monkeypatch, username="root", role="admin")
    resp = client.post("/api/organizations", json={"name": "X", "oidc_provider_id": str(uuid.uuid4())})
    assert resp.status_code == 422
    assert resp.json()["detail"] == "oidc_provider_id does not name an OIDC provider"


async def test_create_requires_a_provider_and_a_name(monkeypatch, wire_db_session):
    provider = await make_provider(wire_db_session)
    client = client_as(monkeypatch, username="root", role="admin")
    assert client.post("/api/organizations", json={"name": "X"}).status_code == 422
    assert client.post("/api/organizations", json={"name": "", "oidc_provider_id": str(provider.id)}).status_code == 422
    assert (
        client.post("/api/organizations", json={"name": "   ", "oidc_provider_id": str(provider.id)}).status_code == 422
    )


async def test_duplicate_deeplynx_id_conflicts(monkeypatch, wire_db_session):
    provider = await make_provider(wire_db_session)
    await make_org(wire_db_session, provider, deeplynx_organization_id=7)
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.post(
        "/api/organizations", json={"name": "B", "oidc_provider_id": str(provider.id), "deeplynx_organization_id": 7}
    )
    assert resp.status_code == 409
    assert resp.json()["detail"] == "Another organization already uses this DeepLynx organization id"


async def test_update_changes_only_sent_fields(monkeypatch, wire_db_session):
    provider = await make_provider(wire_db_session)
    org = await make_org(wire_db_session, provider, description="old", deeplynx_organization_id=3)
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.patch(f"/api/organizations/{org.id}", json={"name": "Renamed", "description": None})
    assert resp.status_code == 200
    body = resp.json()
    assert body["name"] == "Renamed"
    assert body["description"] is None
    assert body["deeplynx_organization_id"] == 3  # not sent, so unchanged


async def test_update_refuses_to_clear_required_fields(monkeypatch, wire_db_session):
    provider = await make_provider(wire_db_session)
    org = await make_org(wire_db_session, provider)
    client = client_as(monkeypatch, username="root", role="admin")

    for body in ({"name": None}, {"oidc_provider_id": None}):
        resp = client.patch(f"/api/organizations/{org.id}", json=body)
        assert resp.status_code == 422
        assert resp.json()["detail"] == "name and oidc_provider_id can't be cleared"


async def test_update_conflicts_on_another_orgs_deeplynx_id(monkeypatch, wire_db_session):
    provider = await make_provider(wire_db_session)
    await make_org(wire_db_session, provider, name="A", deeplynx_organization_id=1)
    org_b = await make_org(wire_db_session, provider, name="B", deeplynx_organization_id=2)
    client = client_as(monkeypatch, username="root", role="admin")

    assert client.patch(f"/api/organizations/{org_b.id}", json={"deeplynx_organization_id": 1}).status_code == 409
    # Re-sending its own id is not a conflict
    assert client.patch(f"/api/organizations/{org_b.id}", json={"deeplynx_organization_id": 2}).status_code == 200


async def test_unknown_org_is_404(monkeypatch, wire_db_session):
    client = client_as(monkeypatch, username="root", role="admin")
    missing = uuid.uuid4()
    assert client.get(f"/api/organizations/{missing}").status_code == 404
    assert client.patch(f"/api/organizations/{missing}", json={"name": "X"}).status_code == 404
    assert client.get(f"/api/organizations/{missing}/members").status_code == 404


# --------------------------------------------------------------------------- #
# Visibility
# --------------------------------------------------------------------------- #


async def test_list_shows_admins_everything_and_members_their_own(monkeypatch, wire_db_session):
    db = wire_db_session
    provider = await make_provider(db)
    mine = await make_org(db, provider, name="Mine")
    await make_org(db, provider, name="Other")
    bob = await make_user(db, "bob")
    await make_member(db, mine, bob)

    admin = client_as(monkeypatch, username="root", role="admin")
    assert [o["name"] for o in admin.get("/api/organizations").json()["organizations"]] == ["Mine", "Other"]

    member = client_as(monkeypatch, username="bob", role="user")
    assert [o["name"] for o in member.get("/api/organizations").json()["organizations"]] == ["Mine"]


async def test_session_without_a_user_row_sees_no_orgs(monkeypatch, wire_db_session):
    provider = await make_provider(wire_db_session)
    await make_org(wire_db_session, provider)
    client = client_as(monkeypatch, username="ghost", role="user")
    assert client.get("/api/organizations").json() == {"organizations": []}


async def test_non_member_gets_404_not_403(monkeypatch, wire_db_session):
    db = wire_db_session
    provider = await make_provider(db)
    org = await make_org(db, provider)
    await make_user(db, "eve")
    client = client_as(monkeypatch, username="eve", role="user")

    assert client.get(f"/api/organizations/{org.id}").status_code == 404
    assert client.get(f"/api/organizations/{org.id}/members").status_code == 404


# --------------------------------------------------------------------------- #
# Members
# --------------------------------------------------------------------------- #


async def test_add_list_and_remove_members(monkeypatch, wire_db_session):
    db = wire_db_session
    provider = await make_provider(db)
    org = await make_org(db, provider)
    alice = await make_user(db, "alice")
    bob = await make_user(db, "bob")
    client = client_as(monkeypatch, username="root", role="admin")

    for user in (bob, alice):
        resp = client.post(f"/api/organizations/{org.id}/members", json={"user_id": str(user.id)})
        assert resp.status_code == 201
        assert resp.json()["user_id"] == str(user.id)

    listed = client.get(f"/api/organizations/{org.id}/members").json()["members"]
    assert [m["username"] for m in listed] == ["alice", "bob"]

    assert client.delete(f"/api/organizations/{org.id}/members/{bob.id}").status_code == 204
    assert [m["username"] for m in client.get(f"/api/organizations/{org.id}/members").json()["members"]] == ["alice"]


async def test_member_can_list_members(monkeypatch, wire_db_session):
    db = wire_db_session
    provider = await make_provider(db)
    org = await make_org(db, provider)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    client = client_as(monkeypatch, username="bob", role="user")

    assert [m["username"] for m in client.get(f"/api/organizations/{org.id}/members").json()["members"]] == ["bob"]


async def test_adding_twice_conflicts(monkeypatch, wire_db_session):
    db = wire_db_session
    provider = await make_provider(db)
    org = await make_org(db, provider)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.post(f"/api/organizations/{org.id}/members", json={"user_id": str(bob.id)})
    assert resp.status_code == 409
    assert resp.json()["detail"] == "User is already a member of this organization"


async def test_adding_unknown_user_or_org_is_404(monkeypatch, wire_db_session):
    db = wire_db_session
    provider = await make_provider(db)
    org = await make_org(db, provider)
    bob = await make_user(db, "bob")
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.post(f"/api/organizations/{org.id}/members", json={"user_id": str(uuid.uuid4())})
    assert resp.status_code == 404
    assert resp.json()["detail"] == "User not found"
    resp = client.post(f"/api/organizations/{uuid.uuid4()}/members", json={"user_id": str(bob.id)})
    assert resp.status_code == 404
    assert resp.json()["detail"] == "Organization not found"


async def test_removing_a_non_member_is_404(monkeypatch, wire_db_session):
    db = wire_db_session
    provider = await make_provider(db)
    org = await make_org(db, provider)
    bob = await make_user(db, "bob")
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.delete(f"/api/organizations/{org.id}/members/{bob.id}")
    assert resp.status_code == 404
    assert resp.json()["detail"] == "User is not a member of this organization"


async def test_removing_a_member_in_a_group_conflicts(monkeypatch, wire_db_session):
    from app.db.models import Group, GroupUser

    db = wire_db_session
    provider = await make_provider(db)
    org = await make_org(db, provider)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    group = Group(organization_id=org.id, name="Designers")
    db.add(group)
    await db.commit()
    db.add(GroupUser(group_id=group.id, organization_users_organization_id=org.id, organization_users_user_id=bob.id))
    await db.commit()
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.delete(f"/api/organizations/{org.id}/members/{bob.id}")
    assert resp.status_code == 409
    assert resp.json()["detail"] == (
        "Remove the member's group memberships, organization roles and project roles first"
    )


async def test_removing_a_member_with_an_org_role_conflicts(monkeypatch, wire_db_session):
    from app.db.models import OrganizationUserRole, Role

    db = wire_db_session
    provider = await make_provider(db)
    org = await make_org(db, provider)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    role = Role(organization_id=org.id, name="Approver")
    db.add(role)
    await db.commit()
    db.add(
        OrganizationUserRole(
            role_id=role.id, organization_users_organization_id=org.id, organization_users_user_id=bob.id
        )
    )
    await db.commit()
    client = client_as(monkeypatch, username="root", role="admin")

    assert client.delete(f"/api/organizations/{org.id}/members/{bob.id}").status_code == 409


async def test_update_switches_and_checks_the_provider(monkeypatch, wire_db_session):
    db = wire_db_session
    old = await make_provider(db, "old")
    new = await make_provider(db, "new")
    org = await make_org(db, old)
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.patch(f"/api/organizations/{org.id}", json={"oidc_provider_id": str(new.id)})
    assert resp.status_code == 200
    assert resp.json()["oidc_provider_id"] == str(new.id)

    resp = client.patch(f"/api/organizations/{org.id}", json={"oidc_provider_id": str(uuid.uuid4())})
    assert resp.status_code == 422
    assert resp.json()["detail"] == "oidc_provider_id does not name an OIDC provider"


async def test_unique_violation_at_flush_becomes_conflict(monkeypatch, wire_db_session):
    """Two requests can both pass the pre-check before either commits; the unique
    constraint then fails at flush, which must still answer 409, not 500."""
    from app.services import rbac

    db = wire_db_session
    provider = await make_provider(db)
    await make_org(db, provider, name="A", deeplynx_organization_id=7)

    async def _not_taken(*args, **kwargs) -> bool:
        return False

    # Simulate the race: the pre-check misses the other row
    monkeypatch.setattr(rbac, "_deeplynx_org_taken", _not_taken)
    with pytest.raises(rbac.Conflict) as exc:
        await rbac.create_organization(db, name="B", oidc_provider_id=provider.id, deeplynx_organization_id=7)
    assert exc.value.detail == rbac.DEEPLYNX_ORG_TAKEN


async def test_a_conflict_keeps_earlier_writes_in_the_same_request(monkeypatch, wire_db_session):
    """The SAVEPOINT around each write undoes only the failed one, so a later write
    (in a route that makes several) doesn't lose the earlier ones, and the session
    stays usable."""
    from sqlalchemy import select

    from app.db.models import Organization
    from app.services import rbac

    db = wire_db_session
    provider = await make_provider(db)
    await make_org(db, provider, name="A", deeplynx_organization_id=7)
    await rbac.create_organization(db, name="Kept", oidc_provider_id=provider.id)

    async def _not_taken(*args, **kwargs) -> bool:
        return False

    monkeypatch.setattr(rbac, "_deeplynx_org_taken", _not_taken)
    with pytest.raises(rbac.Conflict):
        await rbac.create_organization(db, name="Dup", oidc_provider_id=provider.id, deeplynx_organization_id=7)
    await rbac.create_organization(db, name="After", oidc_provider_id=provider.id)
    await db.commit()

    names = sorted((await db.scalars(select(Organization.name))).all())
    assert names == ["A", "After", "Kept"]


async def test_a_raced_update_keeps_earlier_writes_in_the_same_request(monkeypatch, wire_db_session):
    """The same guarantee as for a create, on the update path: the changed attributes are
    applied inside the SAVEPOINT, so a raced unique violation undoes only that update.
    Applied before it, the flush that opens the SAVEPOINT runs the UPDATE outside it, and
    the violation breaks the whole request's transaction."""
    from sqlalchemy import select

    from app.db.models import Organization
    from app.services import rbac

    db = wire_db_session
    provider = await make_provider(db)
    await make_org(db, provider, name="A", deeplynx_organization_id=7)
    target = await make_org(db, provider, name="B")
    await rbac.create_organization(db, name="Kept", oidc_provider_id=provider.id)

    async def _not_taken(*args, **kwargs) -> bool:
        return False

    monkeypatch.setattr(rbac, "_deeplynx_org_taken", _not_taken)
    with pytest.raises(rbac.Conflict):
        await rbac.update_organization(db, target.id, {"deeplynx_organization_id": 7})

    # The session is still usable, and the earlier write in this request survives
    await rbac.create_organization(db, name="After", oidc_provider_id=provider.id)
    await db.commit()
    names = sorted((await db.scalars(select(Organization.name))).all())
    assert names == ["A", "After", "B", "Kept"]


def test_rbac_errors_answer_with_their_status_and_detail():
    """The handler app.main registers turns any service error into the same
    ``{"detail": ...}`` body HTTPException produces.

    Exercised on a throwaway app with the same handler, so no probe route reaches the
    real app's routes or its cached OpenAPI document.
    """
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.main import app
    from app.services import rbac

    handler = app.exception_handlers[rbac.RbacError]
    probe = FastAPI()
    probe.add_exception_handler(rbac.RbacError, handler)
    errors = {"404": rbac.NotFound, "409": rbac.Conflict, "422": rbac.Invalid}

    @probe.get("/{kind}")
    async def _raise(kind):  # unannotated: this file's `from __future__ import annotations` hides str from FastAPI
        raise errors[kind](f"boom {kind}")

    client = TestClient(probe)
    for code in errors:
        resp = client.get(f"/{code}")
        assert resp.status_code == int(code)
        assert resp.json() == {"detail": f"boom {code}"}


def test_is_platform_admin():
    from app.security import User, is_platform_admin

    assert is_platform_admin(User(identifier="root", role="admin"))
    assert not is_platform_admin(User(identifier="bob", role="user"))


async def test_deactivated_member_loses_access_before_the_session_expires(monkeypatch, wire_db_session):
    """is_active is checked only at sign-in, so the RBAC routes check it again."""
    db = wire_db_session
    provider = await make_provider(db)
    org = await make_org(db, provider)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    client = client_as(monkeypatch, username="bob", role="user")
    assert [o["name"] for o in client.get("/api/organizations").json()["organizations"]] == ["Reactor Design"]

    bob.is_active = False
    await db.commit()

    assert client.get("/api/organizations").json() == {"organizations": []}
    assert client.get(f"/api/organizations/{org.id}").status_code == 404
    assert client.get(f"/api/organizations/{org.id}/members").status_code == 404


async def test_only_the_expected_constraint_is_reported_as_the_conflict(monkeypatch, wire_db_session):
    """A different integrity error isn't mislabeled as the DeepLynx conflict."""
    from sqlalchemy.exc import IntegrityError

    from app.services import rbac

    db = wire_db_session
    provider = await make_provider(db)
    await make_org(db, provider, name="A", deeplynx_organization_id=7)

    async def _not_taken(*args, **kwargs) -> bool:
        return False

    monkeypatch.setattr(rbac, "_deeplynx_org_taken", _not_taken)

    # The expected unique violation still becomes the 409 with its message
    with pytest.raises(rbac.Conflict) as exc:
        await rbac.create_organization(db, name="B", oidc_provider_id=provider.id, deeplynx_organization_id=7)
    assert exc.value.detail == rbac.DEEPLYNX_ORG_TAKEN

    # Any other integrity error propagates, rather than reading as a DeepLynx conflict
    async def _no_check(*args, **kwargs) -> None:
        return None

    monkeypatch.setattr(rbac, "_check_provider", _no_check)
    with pytest.raises(IntegrityError):
        await rbac.create_organization(db, name="C", oidc_provider_id=None)  # NOT NULL violation


def test_violates_matches_by_constraint_name_or_sqlite_columns():
    from sqlalchemy.exc import IntegrityError

    from app.services.rbac import _violates

    class _Pg(Exception):
        constraint_name = "uq_organizations_deeplynx_organization_id"

    name, columns = "uq_organizations_deeplynx_organization_id", "organizations.deeplynx_organization_id"
    # Postgres via asyncpg: SQLAlchemy's error is raised from the asyncpg one
    wrapped = Exception("translated")
    wrapped.__cause__ = _Pg()
    assert _violates(IntegrityError("stmt", {}, wrapped), name, columns)
    assert not _violates(IntegrityError("stmt", {}, wrapped), "some_other_constraint", columns)
    # SQLite names only the columns
    sqlite = Exception("UNIQUE constraint failed: organizations.deeplynx_organization_id")
    assert _violates(IntegrityError("stmt", {}, sqlite), name, columns)
    assert not _violates(IntegrityError("stmt", {}, Exception("NOT NULL constraint failed: x")), name, columns)


async def test_a_group_added_after_the_member_check_still_gives_409(monkeypatch, wire_db_session):
    """The pre-check can miss a group membership added by a concurrent request; the
    foreign key then fails the delete, which must still answer 409, not 500.

    SQLite enforces foreign keys only with the pragma, so this test turns it on for its
    own connection."""
    from sqlalchemy import text

    from app.db.models import Group, GroupUser
    from app.services import rbac

    db = wire_db_session
    await db.execute(text("PRAGMA foreign_keys=ON"))
    provider = await make_provider(db)
    org = await make_org(db, provider)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    group = Group(organization_id=org.id, name="Designers")
    db.add(group)
    await db.commit()
    db.add(GroupUser(group_id=group.id, organization_users_organization_id=org.id, organization_users_user_id=bob.id))
    await db.commit()

    async def _missed(*args, **kwargs) -> bool:
        return False  # simulate the race: the pre-check ran before the group row existed

    monkeypatch.setattr(rbac, "_member_in_use", _missed)
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.delete(f"/api/organizations/{org.id}/members/{bob.id}")
    assert resp.status_code == 409
    assert resp.json()["detail"] == rbac.MEMBER_IN_USE


async def test_a_non_foreign_key_error_on_member_removal_is_not_a_409(monkeypatch, wire_db_session):
    """Only a foreign-key violation means "still in use"; any other integrity error on the
    delete propagates rather than reading as MEMBER_IN_USE."""
    from sqlalchemy.exc import IntegrityError

    from app.services import rbac

    db = wire_db_session
    provider = await make_provider(db)
    org = await make_org(db, provider)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)

    async def _flush_fails(*args, **kwargs):
        raise IntegrityError("DELETE", {}, Exception("CHECK constraint failed: something_else"))

    monkeypatch.setattr(db, "flush", _flush_fails)
    with pytest.raises(IntegrityError):
        await rbac.remove_member(db, org.id, bob.id)


def test_is_foreign_key_violation():
    from sqlalchemy.exc import IntegrityError

    from app.services.rbac import _is_foreign_key_violation

    class _Pg(Exception):
        sqlstate = "23503"

    class _PgUnique(Exception):
        sqlstate = "23505"

    for cause, expected in ((_Pg(), True), (_PgUnique(), False)):
        wrapped = Exception("translated")
        wrapped.__cause__ = cause
        assert _is_foreign_key_violation(IntegrityError("stmt", {}, wrapped)) is expected
    assert _is_foreign_key_violation(IntegrityError("stmt", {}, Exception("FOREIGN KEY constraint failed")))
    assert not _is_foreign_key_violation(IntegrityError("stmt", {}, Exception("UNIQUE constraint failed: t.c")))


async def test_clearing_a_required_field_is_rejected_by_the_service(wire_db_session):
    """The rule lives in the service, so every caller gets it, not just this route.
    It's a request-shape error, checked before the organization is looked up."""
    import uuid

    from app.services import rbac

    with pytest.raises(rbac.Invalid) as exc:
        await rbac.update_organization(wire_db_session, uuid.uuid4(), {"name": None})
    assert exc.value.detail == rbac.REQUIRED_NOT_CLEARABLE


@pytest.mark.parametrize("bad", [0, -1, 2**63])
async def test_deeplynx_id_must_fit_a_bigint_and_be_positive(monkeypatch, wire_db_session, bad):
    """Out-of-range ids are a 422 at the edge, not a Postgres 500."""
    provider = await make_provider(wire_db_session)
    org = await make_org(wire_db_session, provider)
    client = client_as(monkeypatch, username="root", role="admin")

    create = client.post(
        "/api/organizations", json={"name": "X", "oidc_provider_id": str(provider.id), "deeplynx_organization_id": bad}
    )
    assert create.status_code == 422
    assert client.patch(f"/api/organizations/{org.id}", json={"deeplynx_organization_id": bad}).status_code == 422


async def test_deeplynx_id_accepts_the_bigint_maximum(monkeypatch, wire_db_session):
    provider = await make_provider(wire_db_session)
    client = client_as(monkeypatch, username="root", role="admin")
    resp = client.post(
        "/api/organizations",
        json={"name": "X", "oidc_provider_id": str(provider.id), "deeplynx_organization_id": 2**63 - 1},
    )
    assert resp.status_code == 201
    assert resp.json()["deeplynx_organization_id"] == 2**63 - 1


async def test_make_provider_can_be_called_twice(wire_db_session):
    """Each provider gets its own provider_id, so a test can create several."""
    first = await make_provider(wire_db_session)
    second = await make_provider(wire_db_session)
    assert first.provider_id != second.provider_id


# --------------------------------------------------------------------------- #
# Partial updates
# --------------------------------------------------------------------------- #


async def test_an_empty_patch_changes_nothing(monkeypatch, wire_db_session):
    provider = await make_provider(wire_db_session)
    org = await make_org(wire_db_session, provider, description="d", deeplynx_organization_id=5)
    client = client_as(monkeypatch, username="root", role="admin")
    before = client.get(f"/api/organizations/{org.id}").json()

    resp = client.patch(f"/api/organizations/{org.id}", json={})
    assert resp.status_code == 200
    assert resp.json() == before


@pytest.mark.parametrize("field", ["description", "metadata", "deeplynx_organization_id"])
async def test_null_clears_an_optional_field(monkeypatch, wire_db_session, field):
    provider = await make_provider(wire_db_session)
    org = await make_org(wire_db_session, provider, description="d", metadata_={"k": "v"}, deeplynx_organization_id=5)
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.patch(f"/api/organizations/{org.id}", json={field: None})
    assert resp.status_code == 200
    assert resp.json()[field] is None


async def test_clearing_the_deeplynx_id_frees_it_for_another_org(monkeypatch, wire_db_session):
    provider = await make_provider(wire_db_session)
    org_a = await make_org(wire_db_session, provider, name="A", deeplynx_organization_id=5)
    client = client_as(monkeypatch, username="root", role="admin")

    assert client.patch(f"/api/organizations/{org_a.id}", json={"deeplynx_organization_id": None}).status_code == 200
    resp = client.post(
        "/api/organizations", json={"name": "B", "oidc_provider_id": str(provider.id), "deeplynx_organization_id": 5}
    )
    assert resp.status_code == 201


# --------------------------------------------------------------------------- #
# Behavior the PR states, pinned so a change to it fails visibly
# --------------------------------------------------------------------------- #


async def test_an_admin_session_without_a_user_row_keeps_full_access(monkeypatch, wire_db_session):
    """Admin status comes from the session's role claim, not a users row, so an admin
    whose row is gone keeps access until the token expires. PPLT-489 may change this;
    the test makes that change visible."""
    provider = await make_provider(wire_db_session)
    org = await make_org(wire_db_session, provider)
    client = client_as(monkeypatch, username="ghost-admin", role="admin")

    assert [o["name"] for o in client.get("/api/organizations").json()["organizations"]] == ["Reactor Design"]
    assert client.patch(f"/api/organizations/{org.id}", json={"name": "Renamed"}).status_code == 200


async def test_a_deactivated_user_can_be_added_as_a_member(monkeypatch, wire_db_session):
    """Allowed on purpose, so admins can manage inactive accounts. Once added, the
    deactivated member still sees nothing."""
    db = wire_db_session
    provider = await make_provider(db)
    org = await make_org(db, provider)
    carol = await make_user(db, "carol")
    carol.is_active = False
    await db.commit()
    admin = client_as(monkeypatch, username="root", role="admin")

    assert admin.post(f"/api/organizations/{org.id}/members", json={"user_id": str(carol.id)}).status_code == 201
    member = client_as(monkeypatch, username="carol", role="user")
    assert member.get("/api/organizations").json() == {"organizations": []}


@pytest.mark.parametrize(
    "path",
    [
        "/api/organizations/not-a-uuid",
        "/api/organizations/not-a-uuid/members",
    ],
)
async def test_a_path_id_that_isnt_a_uuid_is_422(monkeypatch, wire_db_session, path):
    client = client_as(monkeypatch, username="root", role="admin")
    assert client.get(path).status_code == 422


async def test_a_member_user_id_that_isnt_a_uuid_is_422(monkeypatch, wire_db_session):
    provider = await make_provider(wire_db_session)
    org = await make_org(wire_db_session, provider)
    client = client_as(monkeypatch, username="root", role="admin")
    assert client.delete(f"/api/organizations/{org.id}/members/not-a-uuid").status_code == 422


async def test_patch_leaves_omitted_fields_alone_and_clears_only_explicit_nulls(monkeypatch, wire_db_session):
    """The documented merge-patch rule: an omitted field is unchanged, an explicit null
    clears. A client that only sends what it changes can't erase the rest."""
    provider = await make_provider(wire_db_session)
    org = await make_org(
        wire_db_session, provider, description="keep me", metadata_={"k": "v"}, deeplynx_organization_id=5
    )
    client = client_as(monkeypatch, username="root", role="admin")

    body = client.patch(f"/api/organizations/{org.id}", json={"name": "Renamed", "metadata": None}).json()
    assert body["name"] == "Renamed"
    assert body["metadata"] is None  # sent as null: cleared
    assert body["description"] == "keep me"  # omitted: unchanged
    assert body["deeplynx_organization_id"] == 5  # omitted: unchanged


def test_patch_docs_state_the_merge_patch_rule():
    """The spec tells clients the rule, and its example body sends one field, not every
    field as null."""
    from app.main import app

    spec = app.openapi()
    update = spec["components"]["schemas"]["OrganizationUpdate"]
    assert update["examples"] == [{"name": "Reactor Design and Safety"}]
    assert "RFC 7396" in update["description"]
    assert "RFC 7396" in spec["paths"]["/api/organizations/{org_id}"]["patch"]["description"]


# --------------------------------------------------------------------------- #
# Existing admin deletes, now that organizations can reference users and providers
# --------------------------------------------------------------------------- #


async def _enforce_foreign_keys(db) -> None:
    """SQLite enforces foreign keys only with this pragma; Postgres always does."""
    from sqlalchemy import text

    await db.execute(text("PRAGMA foreign_keys=ON"))


async def test_deleting_a_user_who_is_an_org_member_is_a_409(monkeypatch, wire_db_session):
    from app.routers.admin_users import USER_IN_USE

    db = wire_db_session
    await _enforce_foreign_keys(db)
    provider = await make_provider(db)
    org = await make_org(db, provider)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.delete(f"/api/admin/users/{bob.id}")
    assert resp.status_code == 409
    assert resp.json()["detail"] == USER_IN_USE


async def test_deleting_a_user_with_a_project_role_is_a_409(monkeypatch, wire_db_session):
    from app.db.models import Project, ProjectUserRole, Role
    from app.routers.admin_users import USER_IN_USE

    db = wire_db_session
    await _enforce_foreign_keys(db)
    provider = await make_provider(db)
    org = await make_org(db, provider)
    project = Project(organization_id=org.id, name="Core")
    db.add(project)
    await db.commit()
    role = Role(project_id=project.id, name="Designer")
    db.add(role)
    await db.commit()
    carol = await make_user(db, "carol")
    db.add(ProjectUserRole(project_id=project.id, user_id=carol.id, role_id=role.id))
    await db.commit()
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.delete(f"/api/admin/users/{carol.id}")
    assert resp.status_code == 409
    assert resp.json()["detail"] == USER_IN_USE


async def test_deleting_an_unreferenced_user_still_works(monkeypatch, wire_db_session):
    db = wire_db_session
    await _enforce_foreign_keys(db)
    await make_user(db, "root", role="admin")
    dave = await make_user(db, "dave")
    client = client_as(monkeypatch, username="root", role="admin")
    assert client.delete(f"/api/admin/users/{dave.id}").status_code == 204


async def test_deleting_a_provider_an_org_uses_is_a_409(monkeypatch, wire_db_session):
    from app.routers.admin_oidc import PROVIDER_IN_USE

    db = wire_db_session
    await _enforce_foreign_keys(db)
    provider = await make_provider(db)
    await make_org(db, provider)
    client = client_as(monkeypatch, username="root", role="admin")

    resp = client.delete(f"/api/admin/oidc-providers/{provider.id}")
    assert resp.status_code == 409
    assert resp.json()["detail"] == PROVIDER_IN_USE


async def test_deleting_an_unused_provider_still_works(monkeypatch, wire_db_session):
    db = wire_db_session
    await _enforce_foreign_keys(db)
    provider = await make_provider(db)
    client = client_as(monkeypatch, username="root", role="admin")
    assert client.delete(f"/api/admin/oidc-providers/{provider.id}").status_code == 204


# --------------------------------------------------------------------------- #
# Documented 422 shapes
# --------------------------------------------------------------------------- #


def _documented_422(method: str, path: str) -> set[str]:
    from app.main import app

    schema = app.openapi()["paths"][path][method]["responses"]["422"]["content"]["application/json"]["schema"]
    return {ref["$ref"].rsplit("/", 1)[-1] for ref in schema.get("oneOf", [schema])}


async def test_post_documents_and_returns_both_422_shapes(monkeypatch, wire_db_session):
    """POST answers its own 422 (detail is a string) for an unknown provider and
    FastAPI's (detail is a list) for a malformed body; the spec lists both."""
    assert _documented_422("post", "/api/organizations") == {"ErrorResponse", "HTTPValidationError"}
    client = client_as(monkeypatch, username="root", role="admin")

    unknown = client.post("/api/organizations", json={"name": "X", "oidc_provider_id": str(uuid.uuid4())})
    assert unknown.status_code == 422 and isinstance(unknown.json()["detail"], str)
    malformed = client.post("/api/organizations", json={"name": "X"})  # oidc_provider_id missing
    assert malformed.status_code == 422 and isinstance(malformed.json()["detail"], list)


async def test_patch_documents_and_returns_both_422_shapes(monkeypatch, wire_db_session):
    """PATCH answers its own 422 for clearing a required field and FastAPI's for a
    malformed body or path id; the spec lists both."""
    assert _documented_422("patch", "/api/organizations/{org_id}") == {"ErrorResponse", "HTTPValidationError"}
    provider = await make_provider(wire_db_session)
    org = await make_org(wire_db_session, provider)
    client = client_as(monkeypatch, username="root", role="admin")

    own = client.patch(f"/api/organizations/{org.id}", json={"name": None})
    assert own.status_code == 422 and isinstance(own.json()["detail"], str)
    for resp in (
        client.patch(f"/api/organizations/{org.id}", json={"deeplynx_organization_id": 0}),
        client.patch("/api/organizations/not-a-uuid", json={"name": "X"}),
    ):
        assert resp.status_code == 422 and isinstance(resp.json()["detail"], list)


def test_deeplynx_id_is_int64_in_requests_and_responses():
    """A client generator that maps a bare integer to int32 must read back the id it was
    allowed to send, so every schema carrying it says int64."""
    from app.main import app

    schemas = app.openapi()["components"]["schemas"]
    for name in ("OrganizationCreate", "OrganizationUpdate", "OrganizationOut"):
        field = schemas[name]["properties"]["deeplynx_organization_id"]
        integer = next(option for option in field["anyOf"] if option.get("type") == "integer")
        assert integer["format"] == "int64", name


async def test_a_membership_added_after_the_user_check_still_gives_409(monkeypatch, wire_db_session):
    """The pre-check can miss a membership a concurrent request commits; the foreign key
    then fails the delete, which must still answer 409, not 500."""
    from fastapi.testclient import TestClient

    from app.main import app
    from app.routers import admin_users

    db = wire_db_session
    await _enforce_foreign_keys(db)
    provider = await make_provider(db)
    org = await make_org(db, provider)
    bob = await make_user(db, "bob")
    await make_member(db, org, bob)

    async def _missed(*args, **kwargs) -> bool:
        return False  # simulate the race: the check ran before the membership existed

    monkeypatch.setattr(admin_users, "_user_in_use", _missed)
    signed_in = client_as(monkeypatch, username="root", role="admin")
    client = TestClient(app, raise_server_exceptions=False)
    client.cookies = signed_in.cookies

    resp = client.delete(f"/api/admin/users/{bob.id}")
    assert resp.status_code == 409
    assert resp.json()["detail"] == admin_users.USER_IN_USE


async def test_an_org_added_after_the_provider_check_still_gives_409(monkeypatch, wire_db_session):
    """The in-use check can miss an organization a concurrent request commits; the
    foreign key then fails the delete, which must still answer 409, not 500. The
    provider stays registered, since nothing was deleted."""
    from fastapi.testclient import TestClient

    from app.main import app
    from app.routers import admin_oidc

    db = wire_db_session
    await _enforce_foreign_keys(db)
    provider = await make_provider(db)
    await make_org(db, provider)
    unregistered = []
    monkeypatch.setattr(admin_oidc, "unregister_provider", lambda provider_id: unregistered.append(provider_id))

    # Simulate the race: the in-use check (the only EXISTS on organizations.oidc_provider_id)
    # runs before the organization exists
    real_scalar = db.scalar

    async def _scalar(stmt, *args, **kwargs):
        sql = str(stmt)
        if "EXISTS" in sql.upper() and "organizations.oidc_provider_id" in sql:
            return False
        return await real_scalar(stmt, *args, **kwargs)

    monkeypatch.setattr(db, "scalar", _scalar)
    signed_in = client_as(monkeypatch, username="root", role="admin")
    client = TestClient(app, raise_server_exceptions=False)
    client.cookies = signed_in.cookies

    resp = client.delete(f"/api/admin/oidc-providers/{provider.id}")
    assert resp.status_code == 409
    assert resp.json()["detail"] == admin_oidc.PROVIDER_IN_USE
    assert unregistered == []
