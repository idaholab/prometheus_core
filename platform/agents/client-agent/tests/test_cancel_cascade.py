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

"""A ``CancelTask`` on the turn reaches the specialist tasks the turn waits for.

The orchestrator and the specialist are real ``PrometheusAgent`` apps, so the a2a-sdk's
own cancel handling is under test. The specialist listens on a local port because httpx's
in-process transport cannot stream.
"""

import asyncio
import json
from contextlib import asynccontextmanager
from types import SimpleNamespace
import uuid

import httpx
from prometheus_api.agent import PrometheusAgent
import pytest
import uvicorn

from orchestrator import service, task_tracking
import specialist_cancel
import task_graph
from tests.test_task_graph import _FakeRedis
import tool_discovery

pytestmark = pytest.mark.asyncio
HEADERS = {"Authorization": "Bearer test-secret", "A2A-Version": "1.0"}


@asynccontextmanager
async def _no_record(params, context):
    yield


class _Specialist(PrometheusAgent):
    def __init__(self):
        super().__init__(agent_name="Specialist")
        self.running = 0
        self.unwound = 0
        self.on_cancel_ids: list[str] = []
        self.finish = asyncio.Event()

    _create_execution_record = staticmethod(_no_record)

    async def _execute(self, params, context, event_queue):
        self.running += 1
        try:
            await self.finish.wait()
        except asyncio.CancelledError:
            self.unwound += 1
            raise
        return {"answer": 42}

    async def on_cancel(self, context):
        await asyncio.sleep(0.05)
        self.on_cancel_ids.append(context.task_id)


def _build(agent, tmp_path, *, streaming):
    card = {
        "name": agent.agent_name,
        "description": "Test agent",
        "version": "1.0.0",
        "capabilities": {"streaming": streaming},
        "defaultInputModes": ["text/plain"],
        "defaultOutputModes": ["application/json"],
        "supportedInterfaces": [{"url": "http://agent/", "protocolBinding": "JSONRPC", "protocolVersion": "1.0"}],
        "skills": [{"id": "simulate", "name": "simulate", "description": "Simulate", "tags": ["x"]}],
    }
    path = tmp_path / f"{agent.agent_name}.json"
    path.write_text(json.dumps(card))
    agent.agent_card_path = str(path)
    return agent.build_app(register_on_startup=False)


class _RecordRpcs:
    """ASGI wrapper: records each JSON-RPC method, and can hold back or cut off sends."""

    def __init__(self, app):
        self.app = app
        self.methods: list[str] = []
        self.release_sends = asyncio.Event()
        self.release_sends.set()
        self.cut_sends = asyncio.Event()
        self.reject_sends = False

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        message = await receive()
        body = message["body"]
        while message.get("more_body"):
            message = await receive()
            body += message["body"]
        method = json.loads(body)["method"]
        self.methods.append(method)
        if "Send" in method:
            await self.release_sends.wait()
            if self.reject_sends:
                rejected = httpx.Response(200, json={"jsonrpc": "2.0", "id": "1", "error": {"code": -32602}})
                await send({"type": "http.response.start", "status": 200, "headers": rejected.headers.raw})
                return await send({"type": "http.response.body", "body": rejected.content})
        sent = False

        async def replay():
            nonlocal sent
            if not sent:
                sent = True
                return {"type": "http.request", "body": body}
            return await receive()

        response = asyncio.ensure_future(self.app(scope, replay, send))
        if "Send" in method:
            cut = asyncio.ensure_future(self.cut_sends.wait())
            await asyncio.wait({response, cut}, return_when=asyncio.FIRST_COMPLETED)
            cut.cancel()
            if not response.done():
                response.cancel()
                raise ConnectionError("cut")
        await response


@asynccontextmanager
async def _serve(app):
    server = uvicorn.Server(uvicorn.Config(app, port=0, log_level="error", lifespan="off"))
    task = asyncio.create_task(server.serve())
    while not server.started:
        await asyncio.sleep(0.01)
    try:
        yield f"http://127.0.0.1:{server.servers[0].sockets[0].getsockname()[1]}/"
    finally:
        server.force_exit = server.should_exit = True
        await task


async def _until(condition):
    async with asyncio.timeout(5):
        while not condition():
            await asyncio.sleep(0.01)


async def _rpc(client, method, params):
    body = {"jsonrpc": "2.0", "id": "1", "method": method, "params": params}
    return (await client.post("/", json=body, headers=HEADERS)).json()


@asynccontextmanager
async def _turn(monkeypatch, tmp_path, *, streaming, calls=1, hold_sends=False):
    """A running turn that waits for *calls* parallel specialist calls."""
    monkeypatch.setenv("AGENT_SECRET", "test-secret")
    monkeypatch.setenv("PROMETHEUS_TASK_STORE", "memory")
    monkeypatch.setenv("USER_IDENTITY_REQUIRED", "false")
    monkeypatch.setattr(tool_discovery, "AGENT_SECRET", "test-secret")
    monkeypatch.setattr(specialist_cancel, "_LOOKUP_INTERVAL_SECONDS", 0.05)
    monkeypatch.setenv("PROMETHEUS_HEARTBEAT_INTERVAL", "0.02")
    graph = _FakeRedis()
    monkeypatch.setattr(task_graph, "_client", lambda: graph)
    monkeypatch.setattr(service.runtime, "_tools_cache", [object()])
    statuses = []
    monkeypatch.setattr(
        service.runtime,
        "store_status_update",
        lambda conv, text, final=False, **k: statuses.append((conv, text, final)),
    )
    monkeypatch.setattr(service, "get_conversation", lambda conversation_id: None)

    specialist = _Specialist()
    gateway = _RecordRpcs(_build(specialist, tmp_path, streaming=streaming))
    if hold_sends:
        gateway.release_sends.clear()
    orchestrator = service.OrchestratorAgent()
    orchestrator._create_execution_record = _no_record
    orchestrator.list_artifact_references = lambda *a, **k: []
    app = _build(orchestrator, tmp_path, streaming=True)
    turn = SimpleNamespace(specialist=specialist, gateway=gateway, orchestrator=orchestrator, results=[])
    turn.statuses = statuses
    turn.node_ids, turn.sent, turn.finish = [], asyncio.Event(), asyncio.Event()

    async with _serve(gateway) as url:

        async def chat(request):
            async def call():
                async with task_tracking.track_skill(request.conversation_id, "simulate") as tracker:
                    turn.node_ids.append(tracker.node_id)
                    turn.sent.set()
                    return await tool_discovery.call_a2a_agent(
                        url, "simulate", _prefer_streaming=streaming, conversation_id=request.conversation_id
                    )

            turn.results = await asyncio.gather(*(call() for _ in range(calls)), return_exceptions=True)
            await turn.finish.wait()
            return service.ConversationResponse(conversation_id=request.conversation_id, status="answer", message="ok")

        monkeypatch.setattr(service, "chat", chat)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://orchestrator") as client:
            message = {
                "messageId": str(uuid.uuid4()),
                "role": "ROLE_USER",
                "contextId": "conv-1",
                "parts": [{"text": json.dumps({"query": "simulate", "conversation_id": "conv-1"})}],
            }
            sent = await _rpc(client, "SendMessage", {"message": message, "configuration": {"returnImmediately": True}})
            turn.task_id = sent["result"]["task"]["id"]
            turn.rpc = lambda method: _rpc(client, method, {"id": turn.task_id})
            await turn.sent.wait()
            if not hold_sends:
                await _until(lambda: specialist.running == calls)
            yield turn
            specialist.finish.set()
            turn.finish.set()


def _node_states(turn):
    return {task_graph.get_node("conv-1", node).own_state for node in turn.node_ids}


@pytest.mark.parametrize("streaming", [True, False])
async def test_cancelling_the_turn_cancels_every_running_specialist_task(monkeypatch, tmp_path, streaming):
    async with _turn(monkeypatch, tmp_path, streaming=streaming, calls=2) as turn:
        reply = await turn.rpc("CancelTask")

        assert reply["result"]["status"]["state"] == "TASK_STATE_CANCELED"
        assert len(set(turn.specialist.on_cancel_ids)) == 2
        assert turn.specialist.unwound == 2
        assert _node_states(turn) == {"canceled"}
        assert not turn.orchestrator._running_turns
        assert turn.statuses[-1] == ("conv-1", "Request canceled.", True)
        await asyncio.sleep(0.05)
        assert (await turn.rpc("GetTask"))["result"]["status"]["state"] == "TASK_STATE_CANCELED"


@pytest.mark.parametrize("streaming", [True, False])
async def test_a_task_whose_call_was_cut_off_is_cancelled_with_the_turn(monkeypatch, tmp_path, streaming):
    async with _turn(monkeypatch, tmp_path, streaming=streaming) as turn:
        turn.gateway.cut_sends.set()
        await _until(lambda: turn.results)
        assert isinstance(turn.results[0], Exception)
        assert turn.specialist.unwound == 0

        await turn.rpc("CancelTask")
        assert turn.specialist.unwound == 1


@pytest.mark.parametrize("streaming", [True, False])
async def test_a_call_that_reaches_the_agent_after_the_cancel_is_cancelled(monkeypatch, tmp_path, streaming):
    async with _turn(monkeypatch, tmp_path, streaming=streaming, hold_sends=True) as turn:
        await _until(lambda: turn.gateway.methods)
        cancel = asyncio.create_task(turn.rpc("CancelTask"))
        await _until(lambda: turn.gateway.methods.count("ListTasks") == 8)
        turn.gateway.release_sends.set()
        await cancel
        assert turn.specialist.unwound == turn.specialist.running == 1


async def test_a_specialist_is_cancelled_before_its_stream_closes(monkeypatch, tmp_path):
    """The gateway withdraws a pending approval when the stream closes, and its agent reads that as a decline."""
    async with _turn(monkeypatch, tmp_path, streaming=True) as turn:
        (running,) = turn.orchestrator._running_turns.values()
        streams_open = []
        cancel_calls = specialist_cancel.cancel_calls

        async def recorded(calls):
            await cancel_calls(calls)
            streams_open.append(not running.turn_task.done() and not running.turn_task.cancelling())

        monkeypatch.setattr(specialist_cancel, "cancel_calls", recorded)
        await turn.rpc("CancelTask")
        assert streams_open == [True]
        assert turn.specialist.unwound == 1


@pytest.mark.parametrize("streaming", [True, False])
async def test_a_turn_that_moved_on_stops_before_its_failed_calls_are_looked_up(monkeypatch, tmp_path, streaming):
    """It would finish and save a reply meanwhile."""
    async with _turn(monkeypatch, tmp_path, streaming=streaming, hold_sends=True) as turn:
        turn.gateway.reject_sends = True
        turn.gateway.release_sends.set()
        await _until(lambda: turn.results)
        (running,) = turn.orchestrator._running_turns.values()
        stopped = []
        cancel_calls = specialist_cancel.cancel_calls

        async def recorded(calls):
            stopped.append(running.chat_task.cancelled())
            await cancel_calls(calls)

        monkeypatch.setattr(specialist_cancel, "cancel_calls", recorded)
        monkeypatch.setattr(specialist_cancel, "_FAILED_CALL_LOOKUP_SECONDS", 0.1)
        async with asyncio.timeout(3):
            await turn.rpc("CancelTask")
        assert stopped == [True]


async def test_the_turn_stops_even_if_on_cancel_runs_out_of_time(monkeypatch, tmp_path):
    async with _turn(monkeypatch, tmp_path, streaming=True) as turn:
        (running,) = turn.orchestrator._running_turns.values()

        async def hangs(calls):
            await asyncio.Event().wait()

        monkeypatch.setattr(specialist_cancel, "cancel_calls", hangs)
        with pytest.raises(TimeoutError):
            await asyncio.wait_for(turn.orchestrator.on_cancel(SimpleNamespace(task_id=turn.task_id)), 0.05)
        assert running.chat_task.cancelled()
        assert turn.statuses[-1] == ("conv-1", "Request canceled.", True)


async def test_a_turn_being_cancelled_does_not_move_to_the_background(monkeypatch, tmp_path):
    async with _turn(monkeypatch, tmp_path, streaming=True) as turn:
        (running,) = turn.orchestrator._running_turns.values()
        cancel_calls = specialist_cancel.cancel_calls

        async def recorded(calls):
            calls.cancelling = True
            running.tracking.background_requested.set()
            await asyncio.sleep(0.05)
            await cancel_calls(calls)

        monkeypatch.setattr(specialist_cancel, "cancel_calls", recorded)
        await turn.rpc("CancelTask")
        assert not [text for _, text, _ in turn.statuses if "background" in text]
        assert running.chat_task.cancelled()


async def test_a_call_that_times_out_during_the_cancel_does_not_return(monkeypatch):
    calls = specialist_cancel.track_calls()

    async def times_out(*args, **kwargs):
        calls.cancelling = True
        raise httpx.ReadTimeout("slow")

    monkeypatch.setattr(tool_discovery, "stream_a2a_request", times_out)
    call = asyncio.create_task(tool_discovery.call_a2a_agent("http://agent", "simulate", _prefer_streaming=True))
    done, _ = await asyncio.wait({call}, timeout=0.05)
    assert not done
    call.cancel()


async def test_no_call_starts_once_the_turn_is_being_cancelled(monkeypatch):
    """A batch goes on to its next item when one fails, and a cancelled specialist looks like a failure."""
    calls = specialist_cancel.track_calls()
    await specialist_cancel.cancel_calls(calls)
    call = asyncio.create_task(specialist_cancel.open_call(specialist_cancel.OpenCall("http://agent", {}, "m-1", None)))
    done, _ = await asyncio.wait({call}, timeout=0.05)
    assert not done
    assert calls == []
    call.cancel()


@pytest.mark.parametrize("streaming", [True, False])
async def test_a_cancelled_call_does_not_return_to_the_turn(monkeypatch, tmp_path, streaming):
    """The turn would take it for a failure, go on, and save a reply."""
    async with _turn(monkeypatch, tmp_path, streaming=streaming) as turn:
        turn.finish.set()
        await turn.rpc("CancelTask")
        assert turn.results == []


async def test_a_running_stream_is_cancelled_without_listing_tasks(monkeypatch, tmp_path):
    async with _turn(monkeypatch, tmp_path, streaming=True) as turn:
        await turn.rpc("CancelTask")
        assert turn.gateway.methods == ["SendStreamingMessage", "GetTask", "CancelTask"]


async def test_a_specialist_is_cancelled_even_if_the_turn_does_not_stop(monkeypatch, tmp_path):
    monkeypatch.setattr(service, "_TURN_STOP_SECONDS", 0.05)
    async with _turn(monkeypatch, tmp_path, streaming=True) as turn:
        (running,) = turn.orchestrator._running_turns.values()
        release = asyncio.Event()

        async def ignores_cancel():
            while not release.is_set():
                try:
                    await release.wait()
                except asyncio.CancelledError:
                    pass

        running.chat_task = asyncio.create_task(ignores_cancel())
        await asyncio.sleep(0)
        await turn.rpc("CancelTask")
        assert turn.specialist.on_cancel_ids
        release.set()


async def test_a_turn_still_being_prepared_is_stopped(monkeypatch):
    """a2a-sdk 1.4 cancels the coroutine only after on_cancel(), so on_cancel() must stop it."""
    orchestrator = service.OrchestratorAgent()
    preparing = asyncio.Event()

    async def prepare(*args):
        preparing.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(orchestrator, "_run_turn", prepare)
    context = SimpleNamespace(task_id="t-1")
    turn = asyncio.create_task(orchestrator._execute({}, context, None))
    await preparing.wait()
    await orchestrator.on_cancel(context)
    await asyncio.wait({turn}, timeout=1)
    assert turn.cancelled()


async def test_a_cancel_of_a_turn_from_before_a_restart_is_logged(capsys):
    await service.OrchestratorAgent().on_cancel(SimpleNamespace(task_id="gone"))
    assert "gone" in capsys.readouterr().out


@pytest.mark.parametrize("streaming", [True, False])
async def test_a_shutdown_leaves_the_specialist_task_running(monkeypatch, tmp_path, streaming):
    """A restart cancels the turn's coroutine without a CancelTask; the work must survive it."""
    async with _turn(monkeypatch, tmp_path, streaming=streaming) as turn:
        (running,) = turn.orchestrator._running_turns.values()
        next(t for t in asyncio.all_tasks() if t.get_name() == f"producer:{turn.task_id}").cancel()
        await asyncio.sleep(0.05)

        assert not running.chat_task.done()
        assert set(turn.gateway.methods) <= {"SendMessage", "SendStreamingMessage"}
        assert turn.specialist.unwound == 0
        assert _node_states(turn) == {"working"}


@pytest.mark.parametrize("streaming", [True, False])
async def test_a_finished_call_is_left_alone(monkeypatch, tmp_path, streaming):
    async with _turn(monkeypatch, tmp_path, streaming=streaming) as turn:
        turn.specialist.finish.set()
        await _until(lambda: turn.results)
        assert turn.results == [{"answer": 42}]

        await turn.rpc("CancelTask")
        assert set(turn.gateway.methods) <= {"SendMessage", "SendStreamingMessage"}
        assert _node_states(turn) == {"completed"}


async def _cancel_one(monkeypatch, replies, **known):
    """Cancel one open call; the agent answers with *replies* by method."""
    methods = []

    async def handler(request):
        body = json.loads(request.content)
        method = body["method"]
        methods.append(method)
        reply = replies[method]
        if callable(reply):
            reply = reply(body["params"])
        if isinstance(reply, Exception):
            raise reply
        if reply == "hangs":
            await asyncio.Event().wait()
        return httpx.Response(200, json=reply)

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        specialist_cancel.httpx, "AsyncClient", lambda **kwargs: real_client(transport=httpx.MockTransport(handler))
    )
    await specialist_cancel.cancel_calls(
        specialist_cancel.TurnCalls([specialist_cancel.OpenCall("http://agent", {}, "m-1", "conv-1", **known)])
    )
    return methods


def _task(state):
    return {"result": {"id": "t-1", "status": {"state": state}}}


LISTED = {"result": {"tasks": [{"id": "t-0"}, {"id": "t-1", "history": [{"messageId": "m-1"}]}]}}


@pytest.mark.parametrize("state", ["TASK_STATE_COMPLETED", "TASK_STATE_INPUT_REQUIRED", "TASK_STATE_AUTH_REQUIRED"])
async def test_a_task_that_stopped_is_not_cancelled(monkeypatch, state):
    assert await _cancel_one(monkeypatch, {"ListTasks": LISTED, "GetTask": _task(state)}) == ["ListTasks", "GetTask"]


async def test_a_task_beyond_the_first_page_is_found(monkeypatch):
    def listed(params):
        return (
            LISTED if params["pageToken"] == "p-2" else {"result": {"tasks": [{"id": "t-0"}], "nextPageToken": "p-2"}}
        )

    replies = {"ListTasks": listed, "GetTask": _task("TASK_STATE_WORKING"), "CancelTask": _task("TASK_STATE_CANCELED")}
    assert await _cancel_one(monkeypatch, replies) == ["ListTasks", "ListTasks", "GetTask", "CancelTask"]


async def test_a_failed_call_whose_task_appears_late_is_cancelled(monkeypatch):
    listings = iter([{"result": {"tasks": []}}, LISTED])
    replies = {
        "ListTasks": lambda params: next(listings),
        "GetTask": _task("TASK_STATE_WORKING"),
        "CancelTask": _task("TASK_STATE_CANCELED"),
    }
    methods = await _cancel_one(monkeypatch, replies, in_flight=False)
    assert methods == ["ListTasks", "ListTasks", "GetTask", "CancelTask"]


async def test_a_paused_task_whose_answer_was_on_its_way_is_cancelled(monkeypatch):
    replies = {"GetTask": _task("TASK_STATE_INPUT_REQUIRED"), "CancelTask": _task("TASK_STATE_CANCELED")}
    assert await _cancel_one(monkeypatch, replies, task_id="t-1", resumes=True) == ["GetTask", "CancelTask"]


@pytest.mark.parametrize(
    "reply", ["text", {}, {"status": {"state": "TASK_STATE_UNSPECIFIED"}}, {"status": "done"}, {"status": None}]
)
async def test_a_call_stays_open_when_its_reply_does_not_say_the_task_stopped(reply):
    calls = specialist_cancel.track_calls()
    call = specialist_cancel.OpenCall("http://agent", {}, "m-1", None)
    await specialist_cancel.open_call(call)
    await specialist_cancel.close_call(call, reply)
    assert calls == [call]
    await specialist_cancel.close_call(call, _task("TASK_STATE_COMPLETED")["result"])
    assert calls == []


async def test_a_refused_cancel_logs_the_code_but_not_the_agents_text(monkeypatch, caplog):
    refusal = {"error": {"code": -32002, "message": "secret user content"}}
    replies = {"ListTasks": LISTED, "GetTask": _task("TASK_STATE_WORKING"), "CancelTask": refusal}
    await _cancel_one(monkeypatch, replies)
    assert "-32002" in caplog.text
    assert "secret" not in caplog.text


@pytest.mark.parametrize(
    ("reply", "logged"),
    [
        (httpx.ConnectError("down"), "Could not cancel"),
        ("hangs", "did not confirm"),
        ({"result": {}}, "did not confirm"),
    ],
)
async def test_an_agent_that_cannot_answer_is_logged(monkeypatch, caplog, reply, logged):
    monkeypatch.setattr(specialist_cancel, "CANCEL_BUDGET_SECONDS", 0.1)
    monkeypatch.setattr(specialist_cancel, "_LOOKUP_INTERVAL_SECONDS", 0.02)
    await _cancel_one(monkeypatch, {"ListTasks": reply})
    assert logged in caplog.text


async def test_a_node_that_cannot_be_marked_canceled_does_not_stop_the_others(monkeypatch, caplog):
    tried = []

    def fails(conversation_id, node_id, **kwargs):
        tried.append(node_id)
        raise ConnectionError("down")

    monkeypatch.setattr(task_graph, "update_own_state", fails)
    task_tracking.cancel_turn(task_tracking._Turn("conv-1", "simulate"), ["n-1", "n-2"])
    assert sorted(tried) == ["n-1", "n-2"]
    for node_id in tried:
        assert f"Failed to mark node {node_id} canceled: down" in caplog.text
