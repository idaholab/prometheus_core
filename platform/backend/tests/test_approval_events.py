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
from typing import Any, Optional

import httpx
import pytest
from fastapi.testclient import TestClient

from app import task_events
from app.agent_store import REGISTRY_KEY
from app.config import settings
from app.contract import ApprovalRequestedEvent, ApprovalResolvedEvent
from app.routers import agent_registry as registry_mod
from app.routers.agent_registry import _TaskIdSniffer
from app.services.interactions import InteractionStore, record_key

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


# Published last; anything that wrongly reached a queue would arrive before it.
_MARKER = ApprovalResolvedEvent(interaction_id="marker", state="accepted", resolved_by="user")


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

    # A fan-out that reached bob's queue would arrive before this marker.
    await event_bus.publish("bobs-tab", _MARKER)
    assert (await _next(queues["bobs-tab"])).interaction_id == "marker"


async def test_removed_session_gets_nothing(fake_redis, event_bus):
    await event_bus.add_user_session("alice", "tab-1")
    await event_bus.remove_user_session("alice", "tab-1")
    queue = await event_bus.register("tab-1")
    await InteractionStore(fake_redis, event_bus).create(**_args())
    # A stale fan-out to the removed session would arrive before this marker.
    await event_bus.publish("tab-1", _MARKER)
    assert (await _next(queue)).interaction_id == "marker"


async def test_a_session_older_than_a_session_lifetime_is_pruned(fake_redis, event_bus, monkeypatch):
    """Sessions that end without a logout don't pile up in the index or get events."""
    from app.services import events as events_mod

    now = 1_000_000.0
    monkeypatch.setattr(events_mod.time, "time", lambda: now)
    await event_bus.add_user_session("alice", "old-tab")
    queues = {sid: await event_bus.register(sid) for sid in ("old-tab", "new-tab")}

    now += settings.token_ttl_seconds + 1
    await event_bus.publish_to_user("alice", _MARKER)  # old-tab is past its lifetime: skipped
    await event_bus.add_user_session("alice", "new-tab")  # and pruned by the next connect
    assert await fake_redis.zrange("user:sids:alice", 0, -1) == ["new-tab"]

    await event_bus.publish_to_user("alice", _MARKER)
    assert (await _next(queues["new-tab"])).interaction_id == "marker"
    await event_bus.publish(
        "old-tab", ApprovalResolvedEvent(interaction_id="direct", state="accepted", resolved_by="user")
    )
    assert (await _next(queues["old-tab"])).interaction_id == "direct"


async def test_fan_out_survives_an_unreadable_session_index(fake_redis, event_bus, monkeypatch, caplog):
    async def _boom(*args):
        raise ConnectionError("valkey down")

    monkeypatch.setattr(fake_redis, "zrangebyscore", _boom)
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
    from app.security import User, is_revoked, issue_token, verify_token

    token = issue_token(User(identifier="alice"))
    client = TestClient(app)
    client.cookies.set(settings.cookie_name, token)
    sid = verify_token(token).sid

    async def _seed() -> None:
        await fake_redis.zadd("user:sids:alice", {sid: 1.0, "other": 1.0})

    asyncio.run(_seed())
    assert client.post("/api/auth/logout").status_code == 200
    assert asyncio.run(fake_redis.zrange("user:sids:alice", 0, -1)) == ["other"]
    assert asyncio.run(is_revoked(fake_redis, sid))


def test_logout_revokes_even_when_the_index_cleanup_fails(fake_redis, monkeypatch, caplog):
    """The fan-out cleanup runs after the AU-1 revocation, so its failure can't skip it."""
    monkeypatch.setattr(settings, "jwt_secret", "test-secret")
    from app.main import app
    from app.security import User, is_revoked, issue_token, verify_token

    async def _boom(user_id, sid):
        raise ConnectionError("valkey down")

    monkeypatch.setattr(app.state.event_bus, "remove_user_session", _boom)
    token = issue_token(User(identifier="alice"))
    client = TestClient(app)
    client.cookies.set(settings.cookie_name, token)
    sid = verify_token(token).sid

    assert client.post("/api/auth/logout").status_code == 200
    assert asyncio.run(is_revoked(fake_redis, sid))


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


async def test_a_request_found_expired_on_reconnect_is_announced_to_every_tab(
    monkeypatch, fake_redis, event_bus, session_store
):
    from starlette.requests import Request

    from app.routers.events import _event_stream

    async def _empty_subscribe(redis, conversation_id):
        return
        yield  # pragma: no cover

    async def _receive() -> dict[str, str]:
        return {"type": "http.request"}

    monkeypatch.setattr(task_events, "subscribe", _empty_subscribe)
    created = await InteractionStore(fake_redis).create(**_args(timeout_seconds=1))
    await fake_redis.hset(record_key(created.record.id), "expires_at", "2000-01-01T00:00:00Z")
    await event_bus.add_user_session("alice", "other-tab")
    other = await event_bus.register("other-tab")

    queue = await event_bus.register("sid-1")
    stream = _event_stream(
        Request({"type": "http", "method": "GET", "headers": []}, _receive),
        event_bus,
        session_store,
        "sid-1",
        fake_redis,
        queue,
        "alice",
    )
    assert await asyncio.wait_for(stream.__anext__(), timeout=2.0) == ": connected\n\n"
    # The re-send runs as the stream moves past `: connected`; drive it like a response would.
    draining = asyncio.ensure_future(stream.__anext__())
    event = await _next(other)
    assert isinstance(event, ApprovalResolvedEvent)
    assert (event.interaction_id, event.state, event.resolved_by) == (created.record.id, "expired", "timeout")
    draining.cancel()
    with pytest.raises(asyncio.CancelledError):
        await draining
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
        if json.loads(request.content)["method"] in ("GetTask", "CancelTask"):
            return httpx.Response(200, json={"jsonrpc": "2.0", "id": "c", "error": {"code": -32001}})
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


async def test_a_caller_disconnect_still_cancels_the_pending_request(fake_redis, monkeypatch):
    """The caller going away cancels the relay; the cleanup must still reach Valkey.

    Uvicorn reports ASGI spec 2.3, so Starlette streams the body in a task group and
    cancels it on ``http.disconnect``. The cleanup then runs in a cancelled task, and
    anyio delivers the cancellation again at its first await that really suspends (as
    a Valkey round trip does; fakeredis doesn't, so each call here sleeps first)."""
    from starlette.responses import StreamingResponse

    store = InteractionStore(fake_redis)
    created = await store.create(**_args())
    real_cancel = InteractionStore.cancel_for_task

    async def cancel_after_a_round_trip(self, task_id, by="system"):
        await asyncio.sleep(0.01)
        return await real_cancel(self, task_id, by)

    monkeypatch.setattr(InteractionStore, "cancel_for_task", cancel_after_a_round_trip)

    class Upstream:
        async def aiter_bytes(self):
            yield _sse({"task": {"id": "task-1", "status": {"state": "TASK_STATE_WORKING"}}})
            await asyncio.sleep(3600)  # the specialist waits for the user

    sent = asyncio.Event()

    async def send(message: dict[str, Any]) -> None:
        if message.get("body"):
            sent.set()

    async def receive() -> dict[str, str]:
        await sent.wait()
        return {"type": "http.disconnect"}

    response = StreamingResponse(registry_mod._iter_bytes(Upstream(), InteractionStore(fake_redis)))  # type: ignore[arg-type]
    await response({"type": "http", "asgi": {"spec_version": "2.3"}}, receive, send)

    stored = await store.get(created.record.id)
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


def test_sniffer_keeps_each_tasks_last_state():
    sniffer = _TaskIdSniffer()
    sniffer.feed(_sse({"task": {"id": "done", "status": {"state": "TASK_STATE_WORKING"}}}))
    sniffer.feed(_sse({"statusUpdate": {"taskId": "done", "status": {"state": "TASK_STATE_COMPLETED"}}}))
    sniffer.feed(_sse({"task": {"id": "asks", "status": {"state": "TASK_STATE_INPUT_REQUIRED"}}}))
    sniffer.feed(_sse({"statusUpdate": {"taskId": "busy", "status": {"state": "TASK_STATE_WORKING"}}}))
    sniffer.feed(_sse({"statusUpdate": {"taskId": "no-state"}}))
    sniffer.feed(_sse({"message": {"messageId": "m-1"}}))  # names no task
    sniffer.feed(_sse({"statusUpdate": {"taskId": 7, "status": {"state": "TASK_STATE_WORKING"}}}))
    assert sniffer.task_ids == {"done", "asks", "busy", "no-state"}
    assert sniffer.unfinished_task_ids() == {"busy", "no-state"}


@pytest.mark.parametrize(
    ("body", "owns"),
    [
        (b'{"method": "SendStreamingMessage", "params": {}}', True),
        (b'{"method": "SendStreamingMessage", "params": {"configuration": {"returnImmediately": true}}}', False),
        (b'{"method": "SendStreamingMessage", "params": {"configuration": {"return_immediately": true}}}', False),
        (b'{"method": "SubscribeToTask", "params": {"id": "task-1"}}', False),
        (b'{"method": "SendStreamingMessage", "params": {"configuration": "fast"}}', False),
        (b'[{"method": "SendStreamingMessage"}]', False),
        (b"not json", False),
    ],
    ids=[
        "streaming",
        "return-immediately",
        "return-immediately-snake",
        "subscribe",
        "bad-configuration",
        "batch",
        "not-json",
    ],
)
def test_only_a_streaming_send_owns_its_tasks(body, owns):
    assert registry_mod._stream_owns_its_tasks(body) is owns


async def _relay(frames: list[bytes], interactions: InteractionStore, cancel_tasks, *, agent_ends: bool) -> None:
    """Relay *frames*; then the agent ends the stream (*agent_ends*), or the caller goes
    away while the agent is still streaming."""
    from starlette.responses import StreamingResponse

    class Upstream:  # only what _iter_bytes reads of an httpx.Response
        async def aiter_bytes(self):
            for frame in frames:
                yield frame
            if not agent_ends:
                await asyncio.sleep(3600)

    sent = asyncio.Event()

    async def send(message: dict[str, Any]) -> None:
        if message.get("body"):
            sent.set()

    async def receive() -> dict[str, str]:
        await sent.wait()
        if agent_ends:
            await asyncio.sleep(3600)
        return {"type": "http.disconnect"}

    relay = registry_mod._iter_bytes(Upstream(), interactions, cancel_tasks)  # type: ignore[arg-type]  # a stand-in for httpx.Response
    await StreamingResponse(relay)({"type": "http", "asgi": {"spec_version": "2.3"}}, receive, send)


async def _offered_for_cancel(frames: list[bytes], fake_redis, *, agent_ends: bool = False) -> list[str]:
    offered: list[str] = []

    async def cancel_tasks(task_ids: set[str]) -> None:
        await asyncio.sleep(0.01)  # a real round trip suspends, inside the cancelled body
        offered.extend(task_ids)

    await _relay(frames, InteractionStore(fake_redis), cancel_tasks, agent_ends=agent_ends)
    return sorted(offered)


def _working(task_id: str = "task-1") -> bytes:
    return _sse({"task": {"id": task_id, "status": {"state": "TASK_STATE_WORKING"}}})


@pytest.mark.parametrize("agent_ends", [False, True], ids=["caller-left", "agent-ended"])
async def test_a_task_the_stream_never_saw_stop_is_offered_for_cancel(fake_redis, agent_ends):
    """An SSE error event can end the stream while the task runs on, so an agent-ended
    stream counts too; _cancel_if_running asks the agent before cancelling."""
    assert await _offered_for_cancel([_working()], fake_redis, agent_ends=agent_ends) == ["task-1"]


@pytest.mark.parametrize("state", ["TASK_STATE_COMPLETED", "TASK_STATE_INPUT_REQUIRED"])
async def test_a_task_seen_stopped_is_not_offered_for_cancel(fake_redis, state):
    frames = [_working(), _sse({"statusUpdate": {"taskId": "task-1", "status": {"state": state}}})]
    assert await _offered_for_cancel(frames, fake_redis) == []


async def test_the_pending_approval_is_cancelled_before_the_agent_is_called(fake_redis):
    store = InteractionStore(fake_redis)
    created = await store.create(**_args())
    seen: list[tuple[str, str | None]] = []

    async def cancel_tasks(task_ids: set[str]) -> None:
        stored = await store.get(created.record.id)
        assert stored is not None
        seen.append((stored.record.state, stored.record.resolved_by))

    await _relay([_working()], store, cancel_tasks, agent_ends=False)
    assert seen == [("cancelled", "system")]


async def test_a_failing_cancel_is_only_logged(fake_redis, caplog):
    async def fails(task_ids: set[str]) -> None:
        raise RuntimeError("boom")

    await _relay([_working()], InteractionStore(fake_redis), fails, agent_ends=False)
    assert "could not cancel tasks ['task-1'] at the agent: boom" in caplog.text


async def test_cancelling_gives_up_after_the_budget(fake_redis, monkeypatch, caplog):
    monkeypatch.setattr(registry_mod, "CANCEL_BUDGET_S", 0.05)

    async def hangs(task_ids: set[str]) -> None:
        await asyncio.sleep(3600)

    await asyncio.wait_for(_relay([_working()], InteractionStore(fake_redis), hangs, agent_ends=False), timeout=5)
    assert "gave up cancelling tasks at the agent" in caplog.text


async def test_a_hanging_task_does_not_hold_up_the_others(monkeypatch):
    """task-2 and task-3 are asked about only side by side: each waits for the other."""
    both_asked = asyncio.Barrier(2)
    cancelled: list[str] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        call = json.loads(request.content)
        task_id = call["params"]["id"]
        if call["method"] == "GetTask":
            if task_id == "stuck":
                await asyncio.sleep(3600)
            await both_asked.wait()
            return _task_reply("TASK_STATE_WORKING", task_id)
        cancelled.append(task_id)
        return _task_reply("TASK_STATE_CANCELED", task_id)

    monkeypatch.setattr(registry_mod, "_make_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    cancelling = registry_mod._cancel_running(
        "thermal-agent", "http://thermal-agent:8000/", {}, {"stuck", "task-2", "task-3"}
    )
    with pytest.raises(TimeoutError):
        await asyncio.wait_for(cancelling, timeout=2)
    assert sorted(cancelled) == ["task-2", "task-3"]


def _task_reply(state: str, task_id: str = "task-1") -> httpx.Response:
    return httpx.Response(
        200, json={"jsonrpc": "2.0", "id": "x", "result": {"id": task_id, "status": {"state": state}}}
    )


_SECRET_ERROR = httpx.Response(
    200, json={"jsonrpc": "2.0", "id": "x", "error": {"code": -32001, "message": "secret input"}}
)


def _thermal_agent(monkeypatch, replies: dict[str, httpx.Response], stream=None) -> list[str]:
    """thermal-agent: *stream* (a working task that drops, by default) for
    SendStreamingMessage/SubscribeToTask, *replies* for the other methods. Returns the
    methods it was called with."""
    monkeypatch.setattr(settings, "agent_secret", SECRET)
    calls: list[str] = []

    async def dropping():
        yield _working()
        raise httpx.ReadError("connection lost")

    def handler(request: httpx.Request) -> httpx.Response:
        method = json.loads(request.content)["method"]
        calls.append(method)
        if method in replies:
            assert request.headers["authorization"] == "Bearer agent-own-secret"
            assert request.headers["a2a-version"] == "1.0"
            expected = {"id": "task-1", "historyLength": 0} if method == "GetTask" else {"id": "task-1"}
            assert json.loads(request.content)["params"] == expected
            return replies[method]
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=(stream or dropping)())

    monkeypatch.setattr(registry_mod, "_make_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    return calls


def _call_thermal(method: str, params: Optional[dict[str, Any]] = None) -> None:
    from app.main import app

    client = TestClient(app)
    _register_thermal(client)
    message = {"jsonrpc": "2.0", "id": "1", "method": method, "params": params or {}}
    headers = {"Authorization": f"Bearer {SECRET}", "Accept": "text/event-stream", "A2A-Version": "1.0"}
    with pytest.raises(httpx.ReadError):  # the stream's own error, not the cleanup's
        client.post("/a2a/thermal-agent", json=message, headers=headers)


def _register_thermal(client: TestClient) -> None:
    reg = {
        "agent_name": "thermal-agent",
        "agent_card_params": {"url": "http://thermal-agent:8000/"},
        "static_headers": {"Authorization": "Bearer agent-own-secret"},
    }
    assert client.post("/v1/agents", json=reg, headers={"Authorization": f"Bearer {SECRET}"}).status_code == 200


def test_a_dropped_stream_cancels_a_task_the_agent_says_is_running(fake_redis, monkeypatch, caplog):
    caplog.set_level("INFO", logger=registry_mod.logger.name)
    replies = {"GetTask": _task_reply("TASK_STATE_WORKING"), "CancelTask": _task_reply("TASK_STATE_CANCELED")}
    calls = _thermal_agent(monkeypatch, replies)
    clients: list[httpx.AsyncClient] = []
    make_client = registry_mod._make_client
    monkeypatch.setattr(registry_mod, "_make_client", lambda: clients.append(make_client()) or clients[-1])
    _call_thermal("SendStreamingMessage")
    assert calls == ["SendStreamingMessage", "GetTask", "CancelTask"]
    assert "cancelled task task-1 at agent 'thermal-agent'" in caplog.text
    assert len(clients) == 2 and all(client.is_closed for client in clients)  # the relay's and the cancel's


@pytest.mark.parametrize("state", ["TASK_STATE_COMPLETED", "TASK_STATE_INPUT_REQUIRED", "input-required"])
def test_a_task_the_agent_does_not_report_running_is_not_cancelled(fake_redis, monkeypatch, state):
    """The stream may have missed its last state (a line too long to read)."""
    calls = _thermal_agent(
        monkeypatch, {"GetTask": _task_reply(state), "CancelTask": _task_reply("TASK_STATE_CANCELED")}
    )
    _call_thermal("SendStreamingMessage")
    assert calls == ["SendStreamingMessage", "GetTask"]


def test_a_dropped_subscription_does_not_cancel_the_task(fake_redis, monkeypatch):
    calls = _thermal_agent(monkeypatch, {"GetTask": _task_reply("TASK_STATE_WORKING")})
    _call_thermal("SubscribeToTask")
    assert calls == ["SubscribeToTask"]


def test_a_return_immediately_stream_does_not_cancel_the_task(fake_redis, monkeypatch):
    """The caller ends that stream on purpose; the task runs on, to be read with GetTask."""
    calls = _thermal_agent(monkeypatch, {"GetTask": _task_reply("TASK_STATE_WORKING")})
    _call_thermal("SendStreamingMessage", {"configuration": {"returnImmediately": True}})
    assert calls == ["SendStreamingMessage"]


@pytest.mark.parametrize(
    "replies",
    [
        {"GetTask": _SECRET_ERROR},
        {"GetTask": _task_reply("TASK_STATE_WORKING"), "CancelTask": _SECRET_ERROR},
        {"GetTask": _task_reply("TASK_STATE_WORKING"), "CancelTask": httpx.Response(200, content=b"")},
        {"GetTask": _task_reply("TASK_STATE_WORKING"), "CancelTask": httpx.Response(502, content=b"secret input")},
        {"GetTask": _task_reply("TASK_STATE_WORKING"), "CancelTask": _task_reply("TASK_STATE_WORKING")},
        {"GetTask": _task_reply("TASK_STATE_WORKING"), "CancelTask": _task_reply("TASK_STATE_CANCELED", "other")},
        {
            "GetTask": _task_reply("TASK_STATE_WORKING"),
            "CancelTask": httpx.Response(200, json={"jsonrpc": "2.0", "id": "x", "error": {"code": "secret input"}}),
        },
        {
            "GetTask": _task_reply("TASK_STATE_WORKING"),
            "CancelTask": httpx.Response(200, json={"jsonrpc": "2.0", "id": "x", "error": {"code": True}}),
        },
    ],
    ids=[
        "get-error",
        "cancel-error",
        "empty-body",
        "http-error",
        "still-working",
        "other-task",
        "text-code",
        "bool-code",
    ],
)
def test_a_cancel_that_did_not_happen_is_logged_without_the_agents_text(fake_redis, monkeypatch, caplog, replies):
    caplog.set_level("INFO", logger=registry_mod.logger.name)
    _thermal_agent(monkeypatch, replies)
    _call_thermal("SendStreamingMessage")
    assert "did not cancel task task-1" in caplog.text
    assert "cancelled task task-1" not in caplog.text
    assert "secret input" not in caplog.text
    assert "error code True" not in caplog.text


def test_an_unreachable_agent_on_cancel_is_only_logged(fake_redis, monkeypatch, caplog):
    def unreachable(request: httpx.Request) -> httpx.Response:
        if json.loads(request.content)["method"] == "GetTask":
            raise httpx.ConnectError("agent down")
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=_dropping_body())

    async def _dropping_body():
        yield _working()
        raise httpx.ReadError("connection lost")

    monkeypatch.setattr(settings, "agent_secret", SECRET)
    monkeypatch.setattr(
        registry_mod, "_make_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(unreachable))
    )
    _call_thermal("SendStreamingMessage")
    assert "could not cancel task task-1 at the agent" in caplog.text


@pytest.mark.parametrize("spec_version", ["2.3", "2.4"])
async def test_a_disconnect_during_a_write_still_cancels_and_closes(fake_redis, monkeypatch, spec_version):
    """2.3: Starlette cancels the response at a blocked send(). 2.4: send() raises OSError
    and Starlette skips ``background``. Either way the relay is left at its yield, so the
    response must close it (running its cleanup) and the upstream client."""
    from app.main import app

    async def endless():
        yield _working()
        await asyncio.sleep(3600)

    calls = _thermal_agent(
        monkeypatch,
        {"GetTask": _task_reply("TASK_STATE_WORKING"), "CancelTask": _task_reply("TASK_STATE_CANCELED")},
        stream=endless,
    )
    clients: list[httpx.AsyncClient] = []
    make_client = registry_mod._make_client

    def tracked_client() -> httpx.AsyncClient:
        clients.append(make_client())
        return clients[-1]

    monkeypatch.setattr(registry_mod, "_make_client", tracked_client)
    await fake_redis.hset(
        REGISTRY_KEY,
        "thermal-agent",
        json.dumps(
            {
                "agent_name": "thermal-agent",
                "agent_card_params": {"url": "http://thermal-agent:8000/"},
                "static_headers": {"Authorization": "Bearer agent-own-secret"},
            }
        ),
    )
    message = json.dumps({"jsonrpc": "2.0", "id": "1", "method": "SendStreamingMessage", "params": {}}).encode()
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": spec_version},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/a2a/thermal-agent",
        "raw_path": b"/a2a/thermal-agent",
        "query_string": b"",
        "root_path": "",
        "headers": [(b"authorization", f"Bearer {SECRET}".encode()), (b"content-type", b"application/json")],
        "client": ("test", 1),
        "server": ("test", 80),
        "app": app,
    }
    body_sent = asyncio.Event()
    request_read = False

    async def receive() -> dict[str, Any]:
        nonlocal request_read
        if not request_read:
            request_read = True
            return {"type": "http.request", "body": message, "more_body": False}
        await body_sent.wait()
        return {"type": "http.disconnect"}

    async def send(event: dict[str, Any]) -> None:
        if event["type"] == "http.response.body" and event.get("body"):
            body_sent.set()
            if spec_version == "2.4":
                raise BrokenPipeError("the caller went away")
            await asyncio.sleep(3600)  # the caller stopped reading

    try:
        await asyncio.wait_for(app(scope, receive, send), timeout=5)
    except Exception as exc:  # 2.4: Starlette reports the disconnect as ClientDisconnect
        assert spec_version == "2.4" and type(exc).__name__ == "ClientDisconnect"
    assert calls == ["SendStreamingMessage", "GetTask", "CancelTask"]
    assert clients and all(client.is_closed for client in clients)


# --------------------------------------------------------------------------- #
# Relay from the client-agent: attach the turn (PPLT-394)
# --------------------------------------------------------------------------- #


async def test_annotate_turn_sets_turn_once_and_reannounces(fake_redis, event_bus):
    await event_bus.add_user_session("alice", "tab-1")
    store = InteractionStore(fake_redis, event_bus)
    created = await store.create(**_args())
    queue = await event_bus.register("tab-1")

    record = await store.annotate_turn(created.record.id, user_id="alice", turn_id="turn-7")
    assert record is not None and record.turn_id == "turn-7"
    event = await _next(queue)
    assert isinstance(event, ApprovalRequestedEvent) and event.interaction.turn_id == "turn-7"
    stored = await store.get(created.record.id)
    assert stored is not None and stored.record.turn_id == "turn-7"

    # Not again, not for another user, not once resolved.
    assert await store.annotate_turn(created.record.id, user_id="alice", turn_id="turn-8") is None
    other = await store.create(**_args(task_id="task-2"))
    assert await store.annotate_turn(other.record.id, user_id="bob", turn_id="t") is None
    await store.answer(other.record.id, user_id="alice", accept=True)
    assert await store.annotate_turn(other.record.id, user_id="alice", turn_id="t") is None


async def test_chat_relay_callback_annotates_the_record(fake_redis, event_bus):
    from starlette.requests import Request

    from app.main import app
    from app.routers.chat import _make_on_interaction

    store = InteractionStore(fake_redis)
    created = await store.create(**_args())
    request = Request({"type": "http", "app": app, "headers": []})
    on_interaction = _make_on_interaction(request, "alice", "turn-3")

    await on_interaction({"interaction": {"id": created.record.id, "kind": "approval"}})
    await on_interaction({"interaction": "garbage"})  # ignored, never raises

    stored = await store.get(created.record.id)
    assert stored is not None and stored.record.turn_id == "turn-3"


async def test_chat_relay_callback_survives_a_failed_annotation(monkeypatch, caplog):
    from starlette.requests import Request

    from app.main import app
    from app.routers.chat import _make_on_interaction

    async def _boom(self, interaction_id, *, user_id, turn_id):
        raise ConnectionError("valkey down")

    monkeypatch.setattr(InteractionStore, "annotate_turn", _boom)
    request = Request({"type": "http", "app": app, "headers": []})
    await _make_on_interaction(request, "alice", "turn-3")({"interaction": {"id": "ia_1"}})
    assert "Could not attach turn turn-3 to interaction ia_1" in caplog.text
