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

"""A turn's ``new_artifacts`` are the artifacts that turn produced, not a catalog diff.

Artifacts registered by a turn running meanwhile (a backgrounded one, or the one
the user sent after it) share the conversation catalog. They must not appear in
this turn's ``new_artifacts``, or the UI renders them under two replies
(Prometheus Artifact Contract, "Frontend viewer ownership").
"""

import asyncio
import copy
from types import SimpleNamespace

import pytest

import file_upload_handler
import orchestrator.service as service_mod
import task_graph
from orchestrator import agent_loop, chat_flow, task_tracking
from prometheus_api.agent import ArtifactReference
from prometheus_api.llm_client import ChatResponse, parse_finish_reason, parse_tool_calls
from prometheus_api.storage_client import connection
from tests.test_task_graph import _FakeRedis

CONV = "conv-turn"
_REAL_HANDLE_UPLOADED_FILES = service_mod.OrchestratorAgent._handle_uploaded_files


class _Registry:
    """In-memory stand-in for the conversation artifact registry."""

    def __init__(self, *ids):
        self.refs = {}
        for i, artifact_id in enumerate(ids):
            self.add(artifact_id, created_at=f"2026-09-30T10:0{i}:00+00:00")

    def add(self, artifact_id, created_at="2026-09-30T11:00:00+00:00"):
        self.refs[artifact_id] = ArtifactReference(
            artifact_id=artifact_id,
            conversation_id=CONV,
            name=f"{artifact_id}.json",
            description="",
            json_body={"id": artifact_id},
            created_at=created_at,
        )

    def register(self, reference):
        self.refs[reference.artifact_id] = reference
        return reference

    def list(self, conversation_id, limit=None):
        return sorted(self.refs.values(), key=lambda r: r.created_at, reverse=True)

    def resolve_by_id(self, conversation_id, artifact_id):
        return self.refs.get(artifact_id)


class _Queue:
    async def enqueue_event(self, event):
        pass


@pytest.fixture()
def orchestrator(monkeypatch):
    monkeypatch.setattr(task_graph, "_client", lambda: _FakeRedis())
    task_tracking._turn.set(None)
    task_tracking._nested_parent.set(None)
    monkeypatch.delenv("PROMETHEUS_BACKGROUND_DEADLINE_SECONDS", raising=False)
    monkeypatch.setattr(service_mod.runtime, "_tools_cache", [object()])
    monkeypatch.setattr(service_mod.runtime, "store_status_update", lambda *a, **k: None)
    monkeypatch.setattr(service_mod, "get_conversation", lambda conversation_id: None)

    recorded = []
    monkeypatch.setattr(service_mod, "record_turn_artifacts", lambda *args: recorded.append(args))

    async def no_upload(self, *args, **kwargs):
        return []

    monkeypatch.setattr(service_mod.OrchestratorAgent, "_handle_uploaded_files", no_upload)

    agent = service_mod.OrchestratorAgent()
    agent.artifact_registry = _Registry("a1")  # an older turn's artifact
    agent.recorded = recorded
    return agent


def _run(agent, query="make a plot", **params):
    return asyncio.run(
        agent._execute({"query": query, "conversation_id": CONV, **params}, SimpleNamespace(context_id=CONV), _Queue())
    )


def _ids(refs):
    return [r["artifact_id"] for r in refs]


# A turn can publish outputs and then pause at a form or an approval gate; what it
# produced is reported the same way as for a turn that finishes.
_FINAL_OR_PAUSED = {
    "completed": {"report": "plotted"},
    "needs_info": {"message": "Gate 2: approve?", "followup_questions": [{"field": "f", "question": "Q?"}]},
    "plan_ready": {"message": "Plan ready", "plan": {"steps": []}},
}


@pytest.mark.parametrize("status", list(_FINAL_OR_PAUSED))
def test_new_artifacts_are_the_ids_the_turn_produced(orchestrator, monkeypatch, status):
    turn_ids = []

    async def fake_chat(request):
        orchestrator.artifact_registry.add("a2")
        task_tracking.record_produced_artifacts(["a2"])  # what the dispatch reported
        orchestrator.artifact_registry.add("a3")  # registered by a turn running meanwhile
        turn_ids.append(task_tracking.current_turn_id())
        return service_mod.ConversationResponse(conversation_id=CONV, status=status, **_FINAL_OR_PAUSED[status])

    monkeypatch.setattr(service_mod, "chat", fake_chat)

    payload = _run(orchestrator)

    assert _ids(payload["new_artifacts"]) == ["a2"]
    assert sorted(_ids(payload["artifacts"])) == ["a1", "a2", "a3"]
    assert orchestrator.recorded == [(CONV, turn_ids[0], ["a2"])]


def test_the_turns_uploads_count_as_produced(orchestrator, monkeypatch):
    async def upload(self, request_payload, conversation_id, context, event_queue):
        orchestrator.artifact_registry.add("up1")
        return ["up1"]

    async def fake_chat(request):
        return service_mod.ConversationResponse(conversation_id=CONV, status="completed", report="ok")

    monkeypatch.setattr(service_mod.OrchestratorAgent, "_handle_uploaded_files", upload)
    monkeypatch.setattr(service_mod, "chat", fake_chat)

    payload = _run(orchestrator)

    assert _ids(payload["new_artifacts"]) == ["up1"]


_ATTACHED = [
    {"name": "loads.csv", "mime_type": "text/csv", "size_bytes": 120, "upload_id": "a" * 32},
    {"name": "plate.png", "mime_type": "image/png", "size_bytes": 4096, "upload_id": "b" * 32},
    {"name": "notes.txt", "mime_type": "text/plain", "size_bytes": 64, "upload_id": "c" * 32},
]
_LOADS, _PLATE, _NOTES = _ATTACHED


def _record(f, artifact_id):
    return {
        "name": f["name"],
        "mime_type": f["mime_type"],
        "size_bytes": f["size_bytes"],
        "artifact_id": artifact_id,
        "saved": artifact_id is not None,
    }


def _summary(f):
    return {"name": f["name"], "mime_type": f["mime_type"], "size_bytes": f["size_bytes"]}


# Each outcome: whether DeepLynx is configured, what upload_files_to_deeplynx returns
# (one artifact id or None per file of _ATTACHED, or the exception it raises), and the
# upload status line that reports a failure.
_UPLOAD_OUTCOMES = {
    "all_saved": (True, ["up-loads.csv", "up-plate.png", "up-notes.txt"], None),
    "one_failed": (True, ["up-loads.csv", None, "up-notes.txt"], "1 of 3 file(s) could not be saved to DeepLynx."),
    "none_saved": (True, [None, None, None], "3 file(s) could not be saved to DeepLynx."),
    "upload_raised": (True, ConnectionError("DeepLynx is down"), "3 file(s) could not be saved to DeepLynx."),
    "storage_unavailable": (False, [], "Received 3 uploaded file(s), but DeepLynx storage is not configured."),
}


def _per_file(outcome):
    """The artifact id each file of _ATTACHED ends with, or None when it was not saved."""
    results = _UPLOAD_OUTCOMES[outcome][1]
    return list(results) + [None] * (len(_ATTACHED) - len(results)) if isinstance(results, list) else [None] * 3


def _expected_uploads(outcome):
    return [_record(f, artifact_id) for f, artifact_id in zip(_ATTACHED, _per_file(outcome))]


def _saved_ids(outcome):
    return [i for i in _per_file(outcome) if i is not None]


def _expected_received(outcome):
    unsaved = [_summary(f) for f, artifact_id in zip(_ATTACHED, _per_file(outcome)) if artifact_id is None]
    return unsaved or None


def _upload_through_deeplynx(monkeypatch, outcome):
    """Run the real upload handler; DeepLynx answers as *outcome* says."""
    configured, results, _notice = _UPLOAD_OUTCOMES[outcome]

    def from_env(*args, **kwargs):
        if not configured:
            raise ValueError("DEEPLYNX_KEY is not set")
        return object()

    def no_llm():
        raise RuntimeError("no LLM in unit tests")  # descriptions fall back to the file names

    async def fake_upload(agent, files, descriptions, context, event_queue, storage_config, user_id=None):
        if isinstance(results, Exception):
            raise results
        refs = []  # one result per file, in file order, as the real handler returns
        for f, artifact_id in zip(files, results, strict=True):
            if artifact_id is None:
                refs.append(None)
                continue
            refs.append(
                agent.artifact_registry.register(
                    ArtifactReference(
                        artifact_id=artifact_id,
                        conversation_id=CONV,
                        name=f.name,
                        description="",
                        created_at="2026-09-30T11:00:00+00:00",
                    )
                )
            )
        return refs

    monkeypatch.setattr(service_mod.OrchestratorAgent, "_handle_uploaded_files", _REAL_HANDLE_UPLOADED_FILES)
    monkeypatch.setattr(connection.ConnectionConfig, "from_env", from_env)
    monkeypatch.setattr(service_mod.runtime, "create_llm", no_llm)
    monkeypatch.setattr(file_upload_handler, "upload_files_to_deeplynx", fake_upload)


@pytest.mark.parametrize("outcome", list(_UPLOAD_OUTCOMES))
def test_response_reports_the_turns_uploads(orchestrator, monkeypatch, outcome):
    notice = _UPLOAD_OUTCOMES[outcome][2]
    seen = {}
    statuses = []

    async def fake_chat(request):
        seen["received_files"] = request.received_files
        seen["newly_uploaded_artifact_ids"] = request.newly_uploaded_artifact_ids
        return service_mod.ConversationResponse(conversation_id=CONV, status="completed", report="ok")

    _upload_through_deeplynx(monkeypatch, outcome)
    monkeypatch.setattr(service_mod, "chat", fake_chat)
    monkeypatch.setattr(service_mod.runtime, "store_status_update", lambda conv_id, msg, *a, **k: statuses.append(msg))

    payload = _run(orchestrator, uploaded_files=[dict(f) for f in _ATTACHED])

    assert payload["message_metadata"]["uploads"] == _expected_uploads(outcome)
    assert _ids(payload["new_artifacts"]) == _saved_ids(outcome)
    assert seen["received_files"] == _expected_received(outcome)
    assert seen["newly_uploaded_artifact_ids"] == (_saved_ids(outcome) or None)
    failure_lines = [m for m in statuses if "could not be saved" in m or "not configured" in m]
    assert failure_lines == ([notice] if notice else [])


def test_the_background_notice_and_the_finisher_carry_the_uploads(orchestrator, monkeypatch):
    expected = _expected_uploads("one_failed")
    spawned = {}

    async def fake_chat(request):
        task_tracking.request_background()
        await asyncio.Event().wait()  # never completes; fake_spawn cancels the task

    def fake_spawn(self, chat_task, conversation_id, root_id, turn):
        spawned["turn"] = turn
        spawned["root_id"] = root_id
        chat_task.cancel()

    _upload_through_deeplynx(monkeypatch, "one_failed")
    monkeypatch.setattr(service_mod, "chat", fake_chat)
    monkeypatch.setattr(service_mod.OrchestratorAgent, "_spawn_background_finisher", fake_spawn)

    notice = _run(orchestrator, query="run a long simulation", uploaded_files=[dict(f) for f in _ATTACHED])

    assert notice["status"] == "backgrounded"
    assert notice["message_metadata"] == {"task_id": spawned["root_id"], "uploads": expected}
    assert spawned["root_id"]

    # What the finisher's build_payload returns when the detached turn completes.
    turn = spawned["turn"]
    done = orchestrator._response_payload_with_artifacts(
        CONV, service_mod.ConversationResponse(conversation_id=CONV, status="completed", report="late"), turn
    )
    assert done["message_metadata"]["uploads"] == expected


class _ScriptedLLM:
    """``runtime.create_llm()`` for the real chat loop: each loop step pops one reply.

    The upload handler's description call (a plain prompt) and the title call
    fail, so both fall back the way they do without an LLM.
    """

    def __init__(self, *steps):
        self.steps = list(steps)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return None

    async def small(self, *args, **kwargs):
        raise RuntimeError("no title LLM in unit tests")

    async def medium(self, messages, **kwargs):
        if isinstance(messages, str):
            raise RuntimeError("no description LLM in unit tests")
        message = self.steps.pop(0)(messages)
        raw = {"choices": [{"message": message, "finish_reason": "stop"}]}
        return ChatResponse(
            text=message.get("content") or "",
            model_alias="medium",
            provider_model=None,
            usage=None,
            raw=raw,
            tool_calls=parse_tool_calls(raw),
            finish_reason=parse_finish_reason(raw),
        )


def test_uploads_in_a_reply_to_a_pending_question_belong_to_the_replying_turn(orchestrator, monkeypatch):
    expected = _expected_uploads("one_failed")
    stored = {}
    seen = {}

    def ask(messages):
        seen["asking_turn_id"] = task_tracking.current_turn_id()
        return {
            "role": "assistant",
            "content": None,
            "tool_calls": [
                {
                    "id": "c1",
                    "type": "function",
                    "function": {
                        "name": "ask_user",
                        "arguments": '{"questions": [{"field": "data", "question": "Which data?"}]}',
                    },
                }
            ],
        }

    def answer(messages):
        seen["reply"] = messages[-1]["content"]  # the ask_user result the reply produced
        seen["turn_id"] = task_tracking.current_turn_id()
        return {"role": "assistant", "content": "Using the attached loads."}

    llm = _ScriptedLLM(ask, answer)
    _upload_through_deeplynx(monkeypatch, "one_failed")
    monkeypatch.setattr(service_mod.runtime, "create_llm", lambda *args, **kwargs: llm)
    monkeypatch.setattr(service_mod.runtime, "ENABLE_WORKFLOW_LIBRARY", False)
    monkeypatch.setattr(
        chat_flow, "get_conversation", lambda conversation_id: copy.deepcopy(stored.get(conversation_id))
    )
    monkeypatch.setattr(
        chat_flow,
        "store_conversation",
        lambda conversation_id, state: stored.update({conversation_id: copy.deepcopy(state)}),
    )
    monkeypatch.setattr(agent_loop, "get_capability_cache", lambda: SimpleNamespace(get_capabilities=_no_capabilities))

    question = _run(orchestrator, query="Size the bracket")
    assert question["status"] == "needs_info"
    assert "uploads" not in (question.get("message_metadata") or {})

    payload = _run(orchestrator, query="Use these files", uploaded_files=[dict(f) for f in _ATTACHED])

    assert llm.steps == []
    assert "up-loads.csv" in seen["reply"] and "plate.png" in seen["reply"]  # routed as the reply
    assert payload["status"] == "answer"
    assert payload["message_metadata"]["uploads"] == expected
    assert seen["turn_id"] != seen["asking_turn_id"]
    # chat_flow wrote the records on the replying turn's user entry when it created it.
    users = [e for e in stored[CONV]["conversation_history"] if e.get("role") == "user"]
    assert [e.get("uploads") for e in users] == [None, expected]
    assert all("artifact_ids" not in e for e in users)


async def _no_capabilities():
    return []


def test_an_echoed_older_artifact_is_not_new(orchestrator, monkeypatch):
    # The response echoes a1 in tool_results; re-ingest registers it again, but
    # this turn did not produce it.
    async def fake_chat(request):
        return service_mod.ConversationResponse(
            conversation_id=CONV,
            status="completed",
            report="reused",
            tool_results={"skill": {"result": {"artifacts": [orchestrator.artifact_registry.refs["a1"].to_dict()]}}},
        )

    monkeypatch.setattr(service_mod, "chat", fake_chat)

    payload = _run(orchestrator)

    assert payload["new_artifacts"] == []
    assert orchestrator.recorded == []


def test_an_artifact_only_in_the_response_json_is_new(orchestrator, monkeypatch):
    # Not a native A2A artifact, so no dispatch reported it, but this response is
    # the one that brought it into the catalog.
    async def fake_chat(request):
        return service_mod.ConversationResponse(
            conversation_id=CONV,
            status="completed",
            report="made",
            tool_results={
                "skill": {
                    "result": {"artifacts": [{"artifact_id": "inline", "name": "inline.json", "json_body": {"k": 1}}]}
                }
            },
        )

    monkeypatch.setattr(service_mod, "chat", fake_chat)

    payload = _run(orchestrator)

    assert _ids(payload["new_artifacts"]) == ["inline"]
    assert orchestrator.recorded[0][2] == ["inline"]


def test_a_slash_command_has_no_turn_and_records_nothing(orchestrator, monkeypatch):
    seen = {}

    async def fake_chat(request):
        orchestrator.artifact_registry.add("x")
        task_tracking.record_produced_artifacts(["x"])  # lands only if a turn began
        seen["turn"] = task_tracking.current_turn()
        return service_mod.ConversationResponse(conversation_id=CONV, status="answer", response_text="listed")

    monkeypatch.setattr(service_mod, "chat", fake_chat)

    payload = _run(orchestrator, query="/artifacts")

    assert seen["turn"] is None
    assert payload["new_artifacts"] == []
    assert orchestrator.recorded == []


def test_the_placeholder_shows_nothing_and_the_finisher_owns_the_turns_artifacts(orchestrator, monkeypatch):
    spawned = {}

    async def fake_chat(request):
        orchestrator.artifact_registry.add("early")
        task_tracking.record_produced_artifacts(["early"])  # produced before the detach
        task_tracking.request_background()
        await asyncio.Event().wait()  # never completes; fake_spawn cancels the task

    def fake_spawn(self, chat_task, conversation_id, root_id, turn):
        spawned["turn"] = turn
        chat_task.cancel()

    monkeypatch.setattr(service_mod, "chat", fake_chat)
    monkeypatch.setattr(service_mod.OrchestratorAgent, "_spawn_background_finisher", fake_spawn)

    placeholder = _run(orchestrator, query="run a long simulation")

    assert placeholder["status"] == "backgrounded"
    assert placeholder["new_artifacts"] == []
    assert orchestrator.recorded == []

    # What the finisher's build_payload returns when the detached turn completes.
    turn = spawned["turn"]
    orchestrator.artifact_registry.add("meanwhile")  # the next turn's artifact
    done = orchestrator._response_payload_with_artifacts(
        CONV, service_mod.ConversationResponse(conversation_id=CONV, status="completed", report="late"), turn
    )
    assert _ids(done["new_artifacts"]) == ["early"]
    assert orchestrator.recorded == [(CONV, turn.turn_id, ["early"])]
