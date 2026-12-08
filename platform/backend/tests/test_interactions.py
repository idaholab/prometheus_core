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

"""Interaction records and routes (app/services/interactions.py, app/routers/interactions.py)."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import identity
from app.config import settings
from app.security import TokenClaims, current_claims
from app.services import interactions as ia

SECRET = "test-agent-secret"
CONV = "conv-1"


@pytest.fixture(scope="module")
def rsa_private_key_pem() -> str:
    from prometheus_api.agent.identity_keygen import generate_keypair

    return generate_keypair(key_size=2048)[0]


@pytest.fixture(autouse=True)
def _env(monkeypatch, rsa_private_key_pem):
    monkeypatch.setattr(settings, "agent_secret", SECRET)
    monkeypatch.setenv("USER_IDENTITY_PRIVATE_KEY", rsa_private_key_pem)


@pytest.fixture
async def alice_token(fake_redis) -> str:
    await fake_redis.sadd("user:convs:alice", CONV)
    token = await identity.mint_for_user("alice")
    assert token
    return token


def agent_headers(token: str = "", agent: str = "thermal-agent", **extra: str) -> dict[str, str]:
    h = {"Authorization": f"Bearer {SECRET}", "X-Agent-Name": agent, **extra}
    if token:
        h["X-User-Token"] = token
    return h


@pytest.fixture
def client() -> TestClient:
    from app.main import app

    return TestClient(app)


@pytest.fixture
def as_user():
    """Sign the browser routes in as a given user (``as_user("alice")``)."""
    from app.main import app

    def _set(sub: str) -> None:
        app.dependency_overrides[current_claims] = lambda: TokenClaims(sub=sub, role="user", sid="s1", exp=0)

    yield _set
    app.dependency_overrides.pop(current_claims, None)


def body(**overrides: Any) -> dict[str, Any]:
    return {"conversation_id": CONV, "task_id": "task-1", "skill": "run", "message": "Delete **3**?", **overrides}


def create(client: TestClient, token: str, **overrides: Any) -> dict[str, Any]:
    resp = client.post("/v1/interactions", json=body(**overrides), headers=agent_headers(token))
    assert resp.status_code == 200, resp.text
    return resp.json()


# --------------------------------------------------------------------------- #
# Create
# --------------------------------------------------------------------------- #


def test_create_returns_id_expiry_and_agent_token(client, alice_token, as_user):
    created = create(client, alice_token, timeout_seconds=60)
    assert created["id"].startswith("ia_")
    assert created["agent_token"]
    expires = datetime.fromisoformat(created["expires_at"].replace("Z", "+00:00"))
    assert timedelta(seconds=55) < expires - datetime.now(timezone.utc) <= timedelta(seconds=60)

    as_user("alice")
    (pending,) = client.get("/api/interactions?state=pending").json()
    assert pending["id"] == created["id"]
    assert pending["agent"] == "thermal-agent"
    assert pending["state"] == "pending"
    assert "agent_token" not in pending and "user_id" not in pending


@pytest.mark.parametrize(
    ("headers", "status"),
    [
        ({}, 401),  # no secret
        ({"Authorization": f"Bearer {SECRET}", "X-User-Token": "x"}, 401),  # no agent name
        ({"Authorization": f"Bearer {SECRET}", "X-Agent-Name": "a"}, 401),  # no user token
        ({"Authorization": f"Bearer {SECRET}", "X-Agent-Name": "a", "X-User-Token": "garbage"}, 401),
    ],
)
def test_create_auth_failures(client, headers, status):
    assert client.post("/v1/interactions", json=body(), headers=headers).status_code == status


def test_create_rejects_a_conversation_the_user_does_not_own(client, alice_token):
    resp = client.post("/v1/interactions", json=body(conversation_id="bobs"), headers=agent_headers(alice_token))
    assert resp.status_code == 404


def test_create_clamps_timeout(client, alice_token):
    created = create(client, alice_token, timeout_seconds=99999)
    expires = datetime.fromisoformat(created["expires_at"].replace("Z", "+00:00"))
    assert expires - datetime.now(timezone.utc) <= timedelta(seconds=ia.MAX_TIMEOUT_SECONDS)


def test_create_rejects_a_nan_timeout(client, alice_token):
    # json.loads accepts the literal NaN; it must answer 422, not 500.
    raw = json.dumps(body(timeout_seconds=float("nan")))
    assert "NaN" in raw
    headers = {**agent_headers(alice_token), "Content-Type": "application/json"}
    resp = client.post("/v1/interactions", content=raw, headers=headers)
    assert resp.status_code == 422
    assert resp.json() == {"detail": "timeout_seconds must be a finite number"}


def test_create_caps_message_size(client, alice_token):
    resp = client.post(
        "/v1/interactions", json=body(message="x" * (ia.MAX_MESSAGE_BYTES + 1)), headers=agent_headers(alice_token)
    )
    assert resp.status_code == 413


def test_one_pending_request_per_task(client, alice_token):
    create(client, alice_token)
    again = client.post("/v1/interactions", json=body(), headers=agent_headers(alice_token))
    assert again.status_code == 409


# --------------------------------------------------------------------------- #
# Answer (browser)
# --------------------------------------------------------------------------- #


def test_user_accepts_then_agent_poll_returns_accepted(client, alice_token, as_user):
    created = create(client, alice_token)
    as_user("alice")
    resp = client.post(f"/api/interactions/{created['id']}", json={"decision": "accept"})
    assert resp.status_code == 200
    assert resp.json()["state"] == "accepted"
    assert resp.json()["resolved_by"] == "user"

    poll = client.get(
        f"/v1/interactions/{created['id']}/answer?wait=0",
        headers=agent_headers(**{"X-Interaction-Token": created["agent_token"]}),
    )
    assert poll.status_code == 200
    assert poll.json() == {"state": "accepted"}
    assert client.get("/api/interactions").json() == []


def test_second_answer_gets_409_with_actual_state(client, alice_token, as_user):
    created = create(client, alice_token)
    as_user("alice")
    client.post(f"/api/interactions/{created['id']}", json={"decision": "decline"})
    late = client.post(f"/api/interactions/{created['id']}", json={"decision": "accept"})
    assert late.status_code == 409
    assert late.json()["state"] == "declined"


def test_another_user_cannot_answer_or_list(client, alice_token, as_user):
    created = create(client, alice_token)
    as_user("bob")
    assert client.get("/api/interactions").json() == []
    assert client.post(f"/api/interactions/{created['id']}", json={"decision": "accept"}).status_code == 404


def test_browser_routes_need_a_session(client):
    assert client.get("/api/interactions").status_code == 401


# --------------------------------------------------------------------------- #
# Poll / cancel (agent)
# --------------------------------------------------------------------------- #


def test_poll_returns_204_while_pending(client, alice_token):
    created = create(client, alice_token)
    poll = client.get(
        f"/v1/interactions/{created['id']}/answer?wait=0",
        headers=agent_headers(**{"X-Interaction-Token": created["agent_token"]}),
    )
    assert poll.status_code == 204


@pytest.mark.parametrize(
    "headers",
    [
        {"X-Interaction-Token": "wrong"},
        {},
    ],
)
def test_poll_and_cancel_need_the_agent_token(client, alice_token, headers):
    created = create(client, alice_token)
    h = agent_headers(**headers)
    assert client.get(f"/v1/interactions/{created['id']}/answer?wait=0", headers=h).status_code == 404
    assert client.delete(f"/v1/interactions/{created['id']}", headers=h).status_code == 404


def test_poll_needs_the_creating_agent(client, alice_token):
    created = create(client, alice_token)
    h = agent_headers(agent="data-agent", **{"X-Interaction-Token": created["agent_token"]})
    assert client.get(f"/v1/interactions/{created['id']}/answer?wait=0", headers=h).status_code == 404


def test_agent_cancel(client, alice_token, as_user):
    created = create(client, alice_token)
    h = agent_headers(**{"X-Interaction-Token": created["agent_token"]})
    assert client.delete(f"/v1/interactions/{created['id']}", headers=h).json() == {"state": "cancelled"}
    as_user("alice")
    late = client.post(f"/api/interactions/{created['id']}", json={"decision": "accept"})
    assert late.status_code == 409
    assert late.json()["resolved_by"] == "agent"


def test_agent_cancel_after_the_user_answered_returns_the_answer(client, alice_token, as_user):
    created = create(client, alice_token)
    as_user("alice")
    assert client.post(f"/api/interactions/{created['id']}", json={"decision": "accept"}).status_code == 200
    h = agent_headers(**{"X-Interaction-Token": created["agent_token"]})
    resp = client.delete(f"/v1/interactions/{created['id']}", headers=h)
    assert (resp.status_code, resp.json()) == (200, {"state": "accepted"})


# --------------------------------------------------------------------------- #
# Expiry and races
# --------------------------------------------------------------------------- #


def test_answer_unknown_id(client, as_user):
    as_user("alice")
    assert client.post("/api/interactions/ia_nope", json={"decision": "accept"}).status_code == 404
