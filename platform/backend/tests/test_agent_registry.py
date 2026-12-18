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

"""/v1/agents registry and /a2a/{agent_name} gateway (app/routers/agent_registry.py)."""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.agent_store import REGISTRY_KEY
from app.config import settings
from app.routers import agent_registry as registry_mod

SECRET = "test-agent-secret"
AUTH = {"Authorization": f"Bearer {SECRET}"}

CARD = {
    "name": "Thermal Agent",
    "url": "http://thermal-agent:8000/",
    "skills": [{"id": "analyze_thermal", "inputSchema": {"type": "object"}}],
}
REGISTRATION = {
    "agent_name": "thermal-agent",
    "agent_card_params": CARD,
    "static_headers": {"Authorization": "Bearer agent-own-secret"},
}


@pytest.fixture(autouse=True)
def agent_secret(monkeypatch):
    monkeypatch.setattr(settings, "agent_secret", SECRET)


@pytest.fixture
def client() -> TestClient:
    from app.main import app

    return TestClient(app)


@pytest.fixture
def upstream(monkeypatch) -> list[httpx.Request]:
    """Route the proxy's outbound calls to an in-process fake agent; return what it saw."""
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        body = json.loads(request.content)
        if body["method"] == "SendStreamingMessage":
            return httpx.Response(
                200,
                headers={"content-type": "text/event-stream"},
                content=b'data: {"n": 1}\n\ndata: {"n": 2}\n\n',
            )
        return httpx.Response(200, json={"jsonrpc": "2.0", "id": body["id"], "result": {"ok": True}})

    monkeypatch.setattr(registry_mod, "_make_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    return seen


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer wrong"}, {"Authorization": SECRET}])
def test_rejects_missing_or_wrong_secret(client, headers):
    assert client.get("/v1/agents", headers=headers).status_code == 401
    assert client.post("/v1/agents", json=REGISTRATION, headers=headers).status_code == 401


def test_fails_closed_without_configured_secret(client, monkeypatch):
    monkeypatch.setattr(settings, "agent_secret", "")
    assert client.get("/v1/agents", headers={"Authorization": "Bearer "}).status_code == 503


def test_register_list_delete(client):
    created = client.post("/v1/agents", json=REGISTRATION, headers=AUTH)
    assert created.status_code == 200
    assert created.json() == {"agent_id": "thermal-agent", "agent_name": "thermal-agent", "agent_card_params": CARD}

    listed = client.get("/v1/agents", headers=AUTH).json()
    # A bare list, as AgentRegistryClient and tool_discovery.discover_agents expect.
    assert listed == [created.json()]
    assert "static_headers" not in json.dumps(listed)

    assert client.delete("/v1/agents/thermal-agent", headers=AUTH).status_code == 200
    assert client.get("/v1/agents", headers=AUTH).json() == []
    assert client.delete("/v1/agents/thermal-agent", headers=AUTH).status_code == 404


def test_reregistration_overwrites(client):
    client.post("/v1/agents", json=REGISTRATION, headers=AUTH)
    moved = {**REGISTRATION, "agent_card_params": {**CARD, "url": "http://elsewhere:8000/"}}
    client.post("/v1/agents", json=moved, headers=AUTH)

    listed = client.get("/v1/agents", headers=AUTH).json()
    assert [e["agent_card_params"]["url"] for e in listed] == ["http://elsewhere:8000/"]


def test_registry_stamps_registered_at(client, fake_redis):
    def stored_registered_at() -> datetime:
        raw = asyncio.run(fake_redis.hget(REGISTRY_KEY, "thermal-agent"))
        return datetime.fromisoformat(json.loads(raw)["registered_at"])

    before = datetime.now(timezone.utc)
    client.post("/v1/agents", json=REGISTRATION, headers=AUTH)
    after = datetime.now(timezone.utc)

    first = stored_registered_at()
    assert first.utcoffset() == timedelta(0)
    assert before <= first <= after

    before_again = datetime.now(timezone.utc)
    client.post("/v1/agents", json=REGISTRATION, headers=AUTH)
    assert before_again <= stored_registered_at() <= datetime.now(timezone.utc)

    # Stored for the backend's own status view only; the LiteLLM-compatible list is unchanged.
    listed = client.get("/v1/agents", headers=AUTH).json()
    assert [set(entry) for entry in listed] == [{"agent_id", "agent_name", "agent_card_params"}]


def test_get_card(client):
    client.post("/v1/agents", json=REGISTRATION, headers=AUTH)
    assert client.get("/a2a/thermal-agent", headers=AUTH).json() == CARD
    assert client.get("/a2a/unknown", headers=AUTH).status_code == 404


def test_proxy_forwards_with_agent_headers(client, upstream):
    client.post("/v1/agents", json=REGISTRATION, headers=AUTH)
    message: dict[str, Any] = {"jsonrpc": "2.0", "id": "1", "method": "SendMessage", "params": {}}

    resp = client.post("/a2a/thermal-agent", json=message, headers={**AUTH, "A2A-Version": "1.0"})

    assert resp.status_code == 200
    assert resp.json() == {"jsonrpc": "2.0", "id": "1", "result": {"ok": True}}
    (sent,) = upstream
    assert str(sent.url) == CARD["url"]
    # The caller's registry token is replaced by the agent's registered credentials.
    assert sent.headers["authorization"] == "Bearer agent-own-secret"
    assert sent.headers["a2a-version"] == "1.0"
    assert json.loads(sent.content) == message


def test_proxy_streams_event_stream_through(client, upstream):
    client.post("/v1/agents", json=REGISTRATION, headers=AUTH)
    message = {"jsonrpc": "2.0", "id": "1", "method": "SendStreamingMessage", "params": {}}

    resp = client.post("/a2a/thermal-agent", json=message, headers=AUTH)

    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/event-stream")
    assert resp.content == b'data: {"n": 1}\n\ndata: {"n": 2}\n\n'


def test_proxy_relays_a_reply_that_is_not_json(client, monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(502, headers={"content-type": "text/plain"}, content=b"bad gateway")

    monkeypatch.setattr(registry_mod, "_make_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    assert client.post("/v1/agents", json=REGISTRATION, headers=AUTH).status_code == 200
    message = {"jsonrpc": "2.0", "id": "1", "method": "GetTask", "params": {"id": "task-1"}}
    response = client.post("/a2a/thermal-agent", json=message, headers=AUTH)
    assert (response.status_code, response.content) == (502, b"bad gateway")


def test_proxy_unknown_agent_404(client, upstream):
    assert client.post("/a2a/unknown", json={}, headers=AUTH).status_code == 404
    assert upstream == []


def test_proxy_unreachable_agent_502(client, monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    monkeypatch.setattr(registry_mod, "_make_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    client.post("/v1/agents", json=REGISTRATION, headers=AUTH)
    assert client.post("/a2a/thermal-agent", json={}, headers=AUTH).status_code == 502


def test_rejects_agent_name_with_a_slash(client, fake_redis):
    """A name is one path segment of every by-name route, so "/" is refused at registration."""
    resp = client.post("/v1/agents", json={**REGISTRATION, "agent_name": "i/o-agent"}, headers=AUTH)

    assert resp.status_code == 422
    assert asyncio.run(fake_redis.hgetall(REGISTRY_KEY)) == {}


def _sdk_registration() -> dict[str, Any]:
    """The exact payload the SDK's AgentRegistryClient posts, built by the SDK itself."""
    from a2a.types import AgentCapabilities, AgentCard, AgentInterface, AgentSkill
    from google.protobuf.json_format import MessageToDict
    from prometheus_api.agent.registry import AgentRegistryClient

    card = AgentCard(
        name="Thermal Agent",
        description="Thermal analysis.",
        supported_interfaces=[
            AgentInterface(url="http://thermal-agent:8000/", protocol_binding="JSONRPC", protocol_version="1.0")
        ],
        version="1.0.0",
        capabilities=AgentCapabilities(streaming=True),
        skills=[AgentSkill(id="analyze_thermal", name="Analyze thermal", description="Runs it.", tags=["thermal"])],
    )
    registry = AgentRegistryClient("http://backend:8000", agent_secret="agent-own-secret")
    _, payload = registry.build_payload(card, raw_agent_card=MessageToDict(card))
    return payload


def test_sdk_registration_keeps_the_v1_list_shape(client):
    """The SDK's own payload registers, and GET /v1/agents returns exactly the fields it
    returned before registered_at existed: what the SDK and the client-agent read."""
    payload = _sdk_registration()

    created = client.post("/v1/agents", json=payload, headers=AUTH)
    listed = client.get("/v1/agents", headers=AUTH).json()

    assert created.status_code == 200
    assert listed == [
        {
            "agent_id": "thermal-agent",
            "agent_name": "thermal-agent",
            "agent_card_params": payload["agent_card_params"],
        }
    ]
    assert "agent-own-secret" not in json.dumps(listed)


def test_registration_reaches_the_status_view(client, monkeypatch):
    """One path from POST /v1/agents to GET /api/agents: the registered_at the registry
    stamps is the one the status view returns, so a renamed key on one side fails here."""
    from app import security
    from app.routers import agents as agents_mod

    async def resolve(host: str, port: int) -> list[str]:
        return ["10.0.0.7"]

    monkeypatch.setattr(agents_mod, "_resolve", resolve)
    monkeypatch.setattr(
        agents_mod,
        "_make_client",
        lambda: httpx.AsyncClient(transport=httpx.MockTransport(lambda request: httpx.Response(200))),
    )
    monkeypatch.setattr(settings, "jwt_secret", "test-secret", raising=False)
    monkeypatch.setattr(security.settings, "jwt_secret", "test-secret", raising=False)

    before = datetime.now(timezone.utc)
    client.post("/v1/agents", json=_sdk_registration(), headers=AUTH)
    after = datetime.now(timezone.utc)
    client.cookies.set(settings.cookie_name, security.issue_token(security.User(identifier="alice"), sid="sid-e2e"))

    rows = client.get("/api/agents").json()["agents"]

    assert [row["agent_name"] for row in rows] == ["thermal-agent"]
    assert before <= datetime.fromisoformat(rows[0]["registered_at"]) <= after
    assert rows[0]["reachable"] is True
    assert [skill["id"] for skill in rows[0]["skills"]] == ["analyze_thermal"]


def _documented(path: str, method: str, code: str) -> list[str]:
    from app.main import app

    examples = app.openapi()["paths"][path][method]["responses"][code]["content"]["application/json"]["examples"]
    return [example["value"]["detail"] for example in examples.values()]


def test_errors_match_their_openapi_examples(client, monkeypatch):
    """The agent-secret and per-route errors are the ones AGENT_SECRET_RESPONSES and
    the route responses= document, so the two can't drift apart."""
    wrong = client.get("/v1/agents", headers={"Authorization": "Bearer wrong"})
    assert wrong.status_code == 401
    assert wrong.json()["detail"] in _documented("/v1/agents", "get", "401")

    missing = client.delete("/v1/agents/thermal-agent", headers=AUTH)
    assert missing.status_code == 404
    # The example names thermal-agent, so the message matches exactly.
    assert missing.json()["detail"] in _documented("/v1/agents/{agent_id}", "delete", "404")

    client.post("/v1/agents", json={**REGISTRATION, "agent_card_params": {**CARD, "url": ""}}, headers=AUTH)
    no_url = client.post("/a2a/thermal-agent", json={}, headers=AUTH)
    assert no_url.status_code == 502
    assert no_url.json()["detail"] in _documented("/a2a/{agent_name}", "post", "502")

    monkeypatch.setattr(settings, "agent_secret", "")
    unset = client.get("/v1/agents", headers={"Authorization": "Bearer "})
    assert unset.status_code == 503
    assert unset.json()["detail"] in _documented("/v1/agents", "get", "503")
