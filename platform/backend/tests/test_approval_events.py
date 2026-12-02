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

"""approval_requested / approval_resolved events: per-user fan-out, re-send on
connect, and cancellation when a proxied specialist stream ends (PPLT-391)."""

from __future__ import annotations

import asyncio
import json
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app import task_events
from app.config import settings
from app.contract import ApprovalRequestedEvent, ApprovalResolvedEvent
from app.routers import agent_registry as registry_mod
from app.routers.agent_registry import _TaskIdSniffer
from app.services.interactions import InteractionStore

SECRET = "test-agent-secret"


def _args(**overrides: Any) -> dict[str, Any]:
    return {
        "user_id": "alice",
        "agent": "thermal-agent",
        "conversation_id": "conv-1",
        "task_id": "task-1",
        "skill": "run",
        "message": "ok?",
        "timeout_seconds": 60,
        **overrides,
    }


async def _next(queue: "asyncio.Queue[Any]") -> Any:
    return await asyncio.wait_for(queue.get(), timeout=2.0)


# --------------------------------------------------------------------------- #
# Fan-out
# --------------------------------------------------------------------------- #


async def test_events_reach_every_session_of_the_user_only(fake_redis, event_bus):
    await event_bus.add_user_session("alice", "tab-1")
    await event_bus.add_user_session("alice", "phone")
    await event_bus.add_user_session("bob", "bobs-tab")
    queues = {sid: await event_bus.register(sid) for sid in ("tab-1", "phone", "bobs-tab")}
    store = InteractionStore(fake_redis, event_bus)

    created = await store.create(**_args())
    for sid in ("tab-1", "phone"):
        event = await _next(queues[sid])
        assert isinstance(event, ApprovalRequestedEvent)
        assert event.interaction.id == created.record.id

    await store.answer(created.record.id, user_id="alice", accept=True)
    for sid in ("tab-1", "phone"):
        event = await _next(queues[sid])
        assert isinstance(event, ApprovalResolvedEvent)
        assert (event.state, event.resolved_by) == ("accepted", "user")

    await asyncio.sleep(0.05)
    assert queues["bobs-tab"].empty()


async def test_removed_session_gets_nothing(fake_redis, event_bus):
    await event_bus.add_user_session("alice", "tab-1")
    await event_bus.remove_user_session("alice", "tab-1")
    queue = await event_bus.register("tab-1")
    await InteractionStore(fake_redis, event_bus).create(**_args())
    await asyncio.sleep(0.05)
    assert queue.empty()


async def test_fan_out_survives_an_unreadable_session_index(fake_redis, event_bus, monkeypatch, caplog):
    async def _boom(key):
        raise ConnectionError("valkey down")

    monkeypatch.setattr(fake_redis, "smembers", _boom)
    event = ApprovalResolvedEvent(interaction_id="ia_1", state="accepted", resolved_by="user")
    await event_bus.publish_to_user("alice", event)
    assert "failed to list sessions of user alice" in caplog.text


async def test_events_route_opens_the_stream_when_the_session_index_fails(event_bus, monkeypatch, caplog):
    from starlette.requests import Request

    from app.main import app
    from app.routers.events import events
    from app.security import TokenClaims

    async def _boom(user_id, sid):
        raise ConnectionError("valkey down")

    monkeypatch.setattr(event_bus, "add_user_session", _boom)
    request = Request({"type": "http", "method": "GET", "headers": [], "app": app})
    claims = TokenClaims(sub="alice", role="user", sid="sid-1", exp=0)

    response = await events(request, claims)
    assert response.media_type == "text/event-stream"
    assert "could not index sid=sid-1 for user fan-out" in caplog.text
    assert event_bus.local_listener_count("sid-1") == 1
    await event_bus.unregister("sid-1", next(iter(event_bus._subscribers["sid-1"])))


def test_logout_removes_the_session_from_the_index(fake_redis, monkeypatch):
    monkeypatch.setattr(settings, "jwt_secret", "test-secret")
    from app.main import app
    from app.security import User, issue_token, verify_token

    token = issue_token(User(identifier="alice"))
    client = TestClient(app)
    client.cookies.set(settings.cookie_name, token)
    sid = verify_token(token).sid

    async def _seed() -> None:
        await fake_redis.sadd("user:sids:alice", sid, "other")

    asyncio.run(_seed())
    assert client.post("/api/auth/logout").status_code == 200
    assert asyncio.run(fake_redis.smembers("user:sids:alice")) == {"other"}


# --------------------------------------------------------------------------- #
# Re-send on connect
# --------------------------------------------------------------------------- #


async def test_stream_resends_pending_requests_after_connect(monkeypatch, fake_redis, event_bus, session_store):
    from starlette.requests import Request

    from app.routers.events import _event_stream

    async def _empty_subscribe(redis, conversation_id):
        return
        yield  # pragma: no cover

    monkeypatch.setattr(task_events, "subscribe", _empty_subscribe)

    store = InteractionStore(fake_redis)
    pending = await store.create(**_args())
    answered = await store.create(**_args(task_id="task-2"))
    await store.answer(answered.record.id, user_id="alice", accept=False)

    async def _receive() -> dict[str, str]:
        return {"type": "http.request"}

    request = Request({"type": "http", "method": "GET", "headers": []}, _receive)
    queue = await event_bus.register("sid-1")
    stream = _event_stream(request, event_bus, session_store, "sid-1", fake_redis, queue, "alice")
    assert await asyncio.wait_for(stream.__anext__(), timeout=2.0) == ": connected\n\n"
    frame = await asyncio.wait_for(stream.__anext__(), timeout=2.0)
    assert frame.startswith("event: approval_requested\n")
    assert pending.record.id in frame
    assert answered.record.id not in frame
    await stream.aclose()


async def test_stream_still_opens_when_pending_requests_cannot_be_read(
    monkeypatch, fake_redis, event_bus, session_store, caplog
):
    from starlette.requests import Request

    from app.routers.events import _event_stream

    async def _empty_subscribe(redis, conversation_id):
        return
        yield  # pragma: no cover

    async def _boom(self, user_id):
        raise ConnectionError("valkey down")

    async def _disconnected() -> dict[str, str]:
        return {"type": "http.disconnect"}

    monkeypatch.setattr(task_events, "subscribe", _empty_subscribe)
    monkeypatch.setattr(InteractionStore, "list_pending", _boom)

    request = Request({"type": "http", "method": "GET", "headers": []}, _disconnected)
    queue = await event_bus.register("sid-1")
    frames = [f async for f in _event_stream(request, event_bus, session_store, "sid-1", fake_redis, queue, "alice")]
    assert frames == [": connected\n\n"]
    assert "could not re-send pending approvals for sid=sid-1" in caplog.text


# --------------------------------------------------------------------------- #
# Lost specialist stream
# --------------------------------------------------------------------------- #


def _sse(result: dict[str, Any]) -> bytes:
    return b"data: " + json.dumps({"jsonrpc": "2.0", "id": "1", "result": result}).encode() + b"\n\n"


def test_sniffer_reads_task_ids_across_chunks():
    sniffer = _TaskIdSniffer()
    frame = _sse({"task": {"id": "t-1", "status": {"state": "TASK_STATE_SUBMITTED"}}})
    sniffer.feed(frame[:10])
    sniffer.feed(frame[10:])
    sniffer.feed(b'{"jsonrpc":"2.0","result":{"statusUpdate":{"taskId":"t-2"}}}\n')
    sniffer.feed(b": ping\n\ndata: not json\n\n")
    sniffer.feed(b"data: {broken\n")
    sniffer.feed(b'data: {"result": ["not", "an", "object"]}\n')
    assert sniffer.task_ids == {"t-1", "t-2"}


def test_sniffer_skips_oversized_lines():
    sniffer = _TaskIdSniffer()
    sniffer.feed(b"data: " + b"x" * (_TaskIdSniffer._MAX_LINE + 10))
    sniffer.feed(b"tail\n")
    sniffer.feed(_sse({"statusUpdate": {"taskId": "t-3"}}))
    assert sniffer.task_ids == {"t-3"}


@pytest.fixture
def proxied_agent(monkeypatch, fake_redis):
    """Register thermal-agent and stream a task that pauses for approval and then drops."""
    monkeypatch.setattr(settings, "agent_secret", SECRET)
    store = InteractionStore(fake_redis)
    created: dict[str, Any] = {}

    async def body():
        yield _sse({"task": {"id": "task-1", "status": {"state": "TASK_STATE_SUBMITTED"}}})
        created["record"] = (await store.create(**_args())).record
        yield _sse({"statusUpdate": {"taskId": "task-1", "status": {"state": "TASK_STATE_WORKING"}}})
        raise httpx.ReadError("agent restarted")

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=body())

    monkeypatch.setattr(registry_mod, "_make_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    return store, created


def test_dropped_specialist_stream_cancels_its_pending_request(proxied_agent):
    from app.main import app

    store, created = proxied_agent
    auth = {"Authorization": f"Bearer {SECRET}"}
    client = TestClient(app)
    reg = {"agent_name": "thermal-agent", "agent_card_params": {"url": "http://thermal-agent:8000/"}}
    assert client.post("/v1/agents", json=reg, headers=auth).status_code == 200

    message = {"jsonrpc": "2.0", "id": "1", "method": "SendStreamingMessage", "params": {}}
    with pytest.raises(httpx.ReadError):
        client.post("/a2a/thermal-agent", json=message, headers=auth)

    stored = asyncio.run(store.get(created["record"].id))
    assert stored is not None
    assert (stored.record.state, stored.record.resolved_by) == ("cancelled", "system")


def test_failed_cancel_on_a_dropped_stream_is_only_logged(proxied_agent, monkeypatch, caplog):
    from app.main import app

    async def _boom(self, task_id, resolved_by):
        raise ConnectionError("valkey down")

    monkeypatch.setattr(InteractionStore, "cancel_for_task", _boom)
    auth = {"Authorization": f"Bearer {SECRET}"}
    client = TestClient(app)
    reg = {"agent_name": "thermal-agent", "agent_card_params": {"url": "http://thermal-agent:8000/"}}
    assert client.post("/v1/agents", json=reg, headers=auth).status_code == 200

    message = {"jsonrpc": "2.0", "id": "1", "method": "SendStreamingMessage", "params": {}}
    with pytest.raises(httpx.ReadError):  # the stream's own error, not the cleanup's
        client.post("/a2a/thermal-agent", json=message, headers=auth)
    assert "could not cancel pending approval of task task-1" in caplog.text
