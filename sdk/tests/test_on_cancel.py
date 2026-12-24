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

"""``CancelTask`` against a real a2a-sdk app: the canceled status and ``on_cancel``."""

import asyncio
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock
import uuid

from a2a.server.request_handlers import DefaultRequestHandler
from a2a.server.routes import create_jsonrpc_routes
from a2a.server.tasks import InMemoryTaskStore
from a2a.types import TaskArtifactUpdateEvent, TaskState, TaskStatusUpdateEvent
import httpx
import pytest
from starlette.applications import Starlette

from prometheus_api.agent import PrometheusAgent
from prometheus_api.agent import base as agent_base
from prometheus_api.agent.events import emit_status_update
from tests.test_a2a_payloads import _payload_agent_card


class _JobAgent(PrometheusAgent):
    """Its work ends when ``on_cancel`` stops the job, as a scheduler's would."""

    def __init__(self, outcome: str = "returns"):
        super().__init__(agent_name="Job")
        self.outcome = outcome
        self.started = asyncio.Event()
        self.job_stopped = asyncio.Event()
        self.cancelled_ids: list[str] = []

    @asynccontextmanager
    async def _create_execution_record(self, params, context):
        yield

    async def _execute(self, params, context, event_queue):
        self.started.set()
        await self.job_stopped.wait()
        return {"status": "finished"}

    async def on_cancel(self, context):
        self.cancelled_ids.append(context.task_id)
        self.job_stopped.set()
        await asyncio.sleep(0.05)
        if self.outcome == "raises":
            raise RuntimeError("scheduler is down")
        if self.outcome == "is cancelled":
            raise asyncio.CancelledError
        if self.outcome == "hangs":
            await asyncio.Event().wait()


async def _rpc(client, method, params):
    body = {"jsonrpc": "2.0", "id": "1", "method": method, "params": params}
    reply = await client.post("/", json=body, headers={"A2A-Version": "1.0"})
    return reply.json()["result"]


@asynccontextmanager
async def _running_task(agent, monkeypatch):
    monkeypatch.setenv("USER_IDENTITY_REQUIRED", "false")
    monkeypatch.setenv("PROMETHEUS_HEARTBEAT_INTERVAL", "0.01")
    handler = DefaultRequestHandler(
        agent_executor=agent.create_executor(),
        task_store=InMemoryTaskStore(),
        agent_card=_payload_agent_card(),
    )
    app = Starlette(routes=create_jsonrpc_routes(handler, rpc_url="/"))
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://agent") as client:
        message = {"messageId": str(uuid.uuid4()), "role": "ROLE_USER", "parts": [{"text": "{}"}]}
        params = {"message": message, "configuration": {"returnImmediately": True}}
        task_id = (await _rpc(client, "SendMessage", params))["task"]["id"]
        await agent.started.wait()
        yield client, task_id


@pytest.mark.parametrize("outcome", ["returns", "raises", "is cancelled", "hangs"])
async def test_a_cancelled_task_stays_canceled_whatever_on_cancel_does(monkeypatch, outcome):
    """Covers REQ-009-43: neither a heartbeat nor the job's own end replaces the status."""
    monkeypatch.setattr(agent_base, "ON_CANCEL_TIMEOUT_SECONDS", 0.1)
    agent = _JobAgent(outcome)
    async with _running_task(agent, monkeypatch) as (client, task_id):
        reply = await _rpc(client, "CancelTask", {"id": task_id})
        await asyncio.sleep(0.05)
        stored = await _rpc(client, "GetTask", {"id": task_id})

    assert agent.cancelled_ids == [task_id]
    assert reply["status"]["state"] == "TASK_STATE_CANCELED"
    assert stored["status"]["state"] == "TASK_STATE_CANCELED"


async def test_on_cancel_runs_for_a_task_paused_at_a_form(monkeypatch):
    class Asks(_JobAgent):
        async def _execute(self, params, context, event_queue):
            await emit_status_update(
                context=context,
                event_queue=event_queue,
                state=TaskState.TASK_STATE_INPUT_REQUIRED,
                final=True,
            )
            self.started.set()

    agent = Asks()
    async with _running_task(agent, monkeypatch) as (client, task_id):
        await asyncio.sleep(0.05)
        paused = await _rpc(client, "GetTask", {"id": task_id})
        reply = await _rpc(client, "CancelTask", {"id": task_id})

    assert paused["status"]["state"] == "TASK_STATE_INPUT_REQUIRED"
    assert reply["status"]["state"] == "TASK_STATE_CANCELED"
    assert agent.cancelled_ids == [task_id]


async def test_a_heartbeat_during_a_slow_unwind_does_not_revive_the_task(monkeypatch):
    """Covers REQ-009-43."""

    class SlowToUnwind(_JobAgent):
        async def _execute(self, params, context, event_queue):
            try:
                return await super()._execute(params, context, event_queue)
            finally:
                await asyncio.sleep(0.1)

    async with _running_task(SlowToUnwind(), monkeypatch) as (client, task_id):
        await _rpc(client, "CancelTask", {"id": task_id})
        await asyncio.sleep(0.15)
        stored = await _rpc(client, "GetTask", {"id": task_id})

    assert stored["status"]["state"] == "TASK_STATE_CANCELED"


async def test_an_error_while_unwinding_does_not_fail_the_cancelled_task(monkeypatch):
    """Covers REQ-009-43."""

    class FailsToCleanUp(_JobAgent):
        async def _execute(self, params, context, event_queue):
            try:
                return await super()._execute(params, context, event_queue)
            finally:
                raise ConnectionError("scheduler is down")

    async with _running_task(FailsToCleanUp(), monkeypatch) as (client, task_id):
        reply = await _rpc(client, "CancelTask", {"id": task_id})
        await asyncio.sleep(0.05)
        stored = await _rpc(client, "GetTask", {"id": task_id})

    assert reply["status"]["state"] == "TASK_STATE_CANCELED"
    assert stored["status"]["state"] == "TASK_STATE_CANCELED"


async def test_artifacts_still_pass_after_the_cancel_but_statuses_do_not():
    """Covers REQ-009-43: a run can hand over partial results while it unwinds."""
    sent = []

    class Queue:
        async def enqueue_event(self, event):
            sent.append(event)

    queue = agent_base._TrackedEventQueue(Queue())
    queue.end_canceled()
    artifact = TaskArtifactUpdateEvent(task_id="t", context_id="c")
    await queue.enqueue_event(TaskStatusUpdateEvent(task_id="t", context_id="c"))
    await queue.enqueue_event(artifact)
    assert sent == [artifact]


async def test_on_cancel_keeps_its_limit_when_the_cancel_request_is_dropped(
    monkeypatch,
):
    """Covers REQ-009-43."""
    monkeypatch.setattr(agent_base, "ON_CANCEL_TIMEOUT_SECONDS", 0.1)
    started, ended = asyncio.Event(), asyncio.Event()

    class Hangs(_JobAgent):
        async def on_cancel(self, context):
            started.set()
            try:
                await asyncio.Event().wait()
            finally:
                ended.set()

    context = SimpleNamespace(task_id="t", context_id="c")
    request = asyncio.create_task(Hangs().create_executor().cancel(context, AsyncMock()))
    await started.wait()
    request.cancel()
    await asyncio.wait_for(ended.wait(), 1)


async def test_a_shutdown_does_not_run_on_cancel(monkeypatch):
    """Covers REQ-009-43: a shutdown cancels the coroutine, and the job must survive it."""
    agent = _JobAgent()
    async with _running_task(agent, monkeypatch) as (_, task_id):
        producer = next(t for t in asyncio.all_tasks() if t.get_name() == f"producer:{task_id}")
        producer.cancel()
        await asyncio.wait({producer})
    assert agent.cancelled_ids == []
