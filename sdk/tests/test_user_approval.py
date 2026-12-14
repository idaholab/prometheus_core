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

"""PrometheusAgent.request_user_approval and the /v1/interactions client.

Covers REQ-009-35..38 and BEH-009-17..18.
"""

import asyncio
import json
import time
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
from a2a.server.agent_execution.context import RequestContext
from a2a.server.events import EventQueue
from google.protobuf.json_format import MessageToDict
from pydantic import ValidationError

from prometheus_api.agent import ApprovalUnavailable, PrometheusAgent, TaskState
from prometheus_api.agent import interactions as interactions_mod
from prometheus_api.agent.identity import UserIdentity, identity_scope
from prometheus_api.agent.interactions import CreatedInteraction, InteractionsClient

BASE = "http://backend:8000"
IDENTITY = UserIdentity(user_id="alice", claims={"sub": "alice"}, raw_token="user-jwt")


class FakeBackend:
    """Stands in for the backend's /v1/interactions routes."""

    def __init__(self, answers: list[Any]) -> None:
        # Each poll pops one answer: a state string, an int status, or an exception.
        self.answers = answers
        self.requests: list[httpx.Request] = []
        self.delete_state = "cancelled"
        self.create_body: dict[str, Any] = {
            "id": "ia_1",
            "expires_at": "2026-11-17T12:15:00Z",
            "agent_token": "tok",
        }
        self.polled = asyncio.Event()

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.method == "POST":
            return httpx.Response(200, json=self.create_body)
        if request.method == "DELETE":
            return httpx.Response(200, json={"state": self.delete_state})
        self.polled.set()
        answer = self.answers.pop(0) if self.answers else 204
        if isinstance(answer, Exception):
            raise answer
        if isinstance(answer, int):
            return httpx.Response(answer)
        return httpx.Response(200, json={"state": answer})

    def by_method(self, method: str) -> list[httpx.Request]:
        return [r for r in self.requests if r.method == method]


@pytest.fixture
def backend(monkeypatch):
    fake = FakeBackend([])
    transport = httpx.MockTransport(fake.handler)
    monkeypatch.setattr(
        InteractionsClient,
        "_client",
        lambda self, timeout=None: httpx.AsyncClient(transport=transport),
    )
    monkeypatch.setenv("REGISTRY_URL", BASE)
    monkeypatch.setenv("AGENT_SECRET", "s3cret")
    monkeypatch.setattr(interactions_mod, "_RETRY_INITIAL", 0.01)
    monkeypatch.setattr(interactions_mod, "_MIN_POLL_GAP", 0.01)
    return fake


@pytest.fixture
def context():
    ctx = MagicMock(spec=RequestContext)
    ctx.task_id = "task-1"
    ctx.context_id = "conv-1"
    ctx.message = None
    return ctx


@pytest.fixture
def event_queue():
    return AsyncMock(spec=EventQueue)


@pytest.fixture
def agent():
    return PrometheusAgent(agent_name="Thermal Agent")


async def _ask(agent, context, event_queue, **kwargs) -> bool:
    with identity_scope(IDENTITY):
        return await agent.request_user_approval(
            context, event_queue, message=kwargs.pop("message", "Delete **3**?"), **kwargs
        )


@pytest.mark.parametrize(("answer", "expected"), [("accepted", True), ("declined", False)])
async def test_returns_the_users_answer(backend, agent, context, event_queue, answer, expected):
    """Covers REQ-009-35, REQ-009-36 and BEH-009-17."""
    backend.answers = [204, answer]
    assert await _ask(agent, context, event_queue) is expected

    (create,) = backend.by_method("POST")
    assert json.loads(create.content) == {
        "kind": "approval",
        "conversation_id": "conv-1",
        "task_id": "task-1",
        "skill": "",
        "message": "Delete **3**?",
        "timeout_seconds": 900.0,
    }
    assert create.headers["authorization"] == "Bearer s3cret"
    assert create.headers["x-user-token"] == "user-jwt"
    assert create.headers["x-agent-name"] == "thermal-agent"
    polls = backend.by_method("GET")
    assert len(polls) == 2
    assert all(p.headers["x-interaction-token"] == "tok" for p in polls)
    assert backend.by_method("DELETE") == []


async def test_emits_a_non_final_pause_event(backend, agent, context, event_queue):
    backend.answers = ["accepted"]
    await _ask(agent, context, event_queue)

    (call,) = event_queue.enqueue_event.call_args_list
    event = call.args[0]
    assert event.status.state == TaskState.TASK_STATE_WORKING
    assert MessageToDict(event.metadata) == {
        "interaction": {
            "id": "ia_1",
            "kind": "approval",
            "message": "Delete **3**?",
            "expires_at": "2026-11-17T12:15:00Z",
        }
    }
    assert event.status.message.parts[0].text == "Waiting for your approval"


@pytest.mark.parametrize("answer", ["expired", "cancelled"])
async def test_expired_and_cancelled_return_false(backend, agent, context, event_queue, answer):
    backend.answers = [answer]
    assert await _ask(agent, context, event_queue) is False


async def test_own_timeout_returns_false_and_cancels(backend, agent, context, event_queue):
    assert await _ask(agent, context, event_queue, timeout_seconds=0.05) is False
    assert len(backend.by_method("DELETE")) == 1


async def test_retries_through_backend_outage(backend, agent, context, event_queue):
    backend.answers = [httpx.ConnectError("down"), 503, "accepted"]
    assert await _ask(agent, context, event_queue) is True
    assert len(backend.by_method("GET")) == 3


async def test_answer_before_the_delete_stands(backend, agent, context, event_queue):
    """The user accepted just before the agent's own timeout (REQ-009-38)."""
    backend.delete_state = "accepted"
    assert await _ask(agent, context, event_queue, timeout_seconds=0.05) is True
    assert len(backend.by_method("DELETE")) == 1


async def test_cancellation_deletes_the_request(backend, agent, context, event_queue):
    """Covers REQ-009-38 and BEH-009-18."""
    task = asyncio.create_task(_ask(agent, context, event_queue, timeout_seconds=30))
    await asyncio.wait_for(backend.polled.wait(), timeout=5)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert len(backend.by_method("DELETE")) == 1


async def test_second_request_for_the_same_task_raises(backend, agent, context, event_queue):
    first = asyncio.create_task(_ask(agent, context, event_queue, timeout_seconds=30))
    await asyncio.wait_for(backend.polled.wait(), timeout=5)
    with pytest.raises(RuntimeError, match="already has a pending"):
        await _ask(agent, context, event_queue, timeout_seconds=0.05)
    first.cancel()
    with pytest.raises(asyncio.CancelledError):
        await first


async def test_failing_pause_event_deletes_the_request(backend, agent, context, event_queue):
    """A strict on_event hook or a closed queue must not leave the card open."""
    event_queue.enqueue_event.side_effect = RuntimeError("queue closed")
    with pytest.raises(RuntimeError, match="queue closed"):
        await _ask(agent, context, event_queue)
    assert len(backend.by_method("DELETE")) == 1
    assert backend.by_method("GET") == []


async def test_malformed_poll_answer_deletes_the_request(backend, agent, context, event_queue):
    backend.answers = ["maybe"]
    with pytest.raises(ValidationError):
        await _ask(agent, context, event_queue)
    assert len(backend.by_method("DELETE")) == 1


async def test_malformed_create_response_raises_approval_unavailable(
    backend, agent, context, event_queue
):
    backend.create_body = {"id": "ia_1"}
    with pytest.raises(ApprovalUnavailable, match="unexpected create response"):
        await _ask(agent, context, event_queue)
    event_queue.enqueue_event.assert_not_called()


async def test_create_failure_raises_approval_unavailable(  # REQ-009-37
    backend, agent, context, event_queue, monkeypatch
):
    def refuse(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"detail": "Missing or invalid user identity token"})

    transport = httpx.MockTransport(refuse)
    monkeypatch.setattr(
        InteractionsClient,
        "_client",
        lambda self, timeout=None: httpx.AsyncClient(transport=transport),
    )
    with pytest.raises(ApprovalUnavailable, match="401"):
        await _ask(agent, context, event_queue)
    event_queue.enqueue_event.assert_not_called()


async def test_needs_a_user_identity(backend, agent, context, event_queue):
    with pytest.raises(ApprovalUnavailable, match="identity"):
        await agent.request_user_approval(context, event_queue, message="ok?")


async def test_sends_the_skill_from_the_request_message(backend, agent, context, event_queue):
    from a2a.types import Message

    context.message = Message(message_id="m1")
    context.message.metadata.update({"skillId": "run_transient"})
    backend.answers = ["accepted"]
    assert await _ask(agent, context, event_queue) is True
    (create,) = backend.by_method("POST")
    assert json.loads(create.content)["skill"] == "run_transient"


async def test_needs_a_registry_url(backend, agent, context, event_queue, monkeypatch):
    monkeypatch.setenv("REGISTRY_URL", " ")
    with pytest.raises(ApprovalUnavailable, match="REGISTRY_URL is blank"):
        await _ask(agent, context, event_queue)
    assert backend.requests == []


async def test_unreachable_backend_raises_approval_unavailable(
    agent, context, event_queue, monkeypatch
):
    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    transport = httpx.MockTransport(down)
    monkeypatch.setattr(
        InteractionsClient,
        "_client",
        lambda self, timeout=None: httpx.AsyncClient(transport=transport),
    )
    monkeypatch.setenv("REGISTRY_URL", BASE)
    with pytest.raises(ApprovalUnavailable, match="unreachable"):
        await _ask(agent, context, event_queue)
    event_queue.enqueue_event.assert_not_called()


async def test_a_failed_cancel_is_only_logged(monkeypatch, caplog):
    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    transport = httpx.MockTransport(down)
    monkeypatch.setattr(
        InteractionsClient,
        "_client",
        lambda self, timeout=None: httpx.AsyncClient(transport=transport),
    )
    client = InteractionsClient(BASE, agent_name="a", agent_secret="s")
    with caplog.at_level("DEBUG", logger=interactions_mod.logger.name):
        state = await client.cancel(CreatedInteraction(id="ia_1", expires_at="", agent_token="tok"))
    assert state is None
    assert "approval ia_1: cancel failed" in caplog.text


async def test_client_uses_the_given_or_default_timeout():
    client = InteractionsClient(BASE, agent_name="a", agent_secret="s", timeout=7.0)
    async with client._client() as default, client._client(timeout=40.0) as long_poll:
        assert default.timeout.read == 7.0
        assert long_poll.timeout.read == 40.0


async def test_poll_4xx_means_cancelled(backend):
    backend.answers = [404]
    client = InteractionsClient(BASE, agent_name="a", agent_secret="s")
    created = CreatedInteraction(id="ia_1", expires_at="", agent_token="tok")
    assert await client.wait_for_answer(created, deadline=time.monotonic() + 5) == "cancelled"
