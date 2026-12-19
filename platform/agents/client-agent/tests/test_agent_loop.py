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

"""Tool-calling orchestration loop: chaining, pauses, resumption, transcript validity."""

from __future__ import annotations

import asyncio
import copy
import inspect
import json
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable, Dict, List, Optional, Sequence

import pytest
import yaml

import runtime_stub  # noqa: F401  (installs prometheus_api.agent stubs)

from prometheus_api.llm_client import ChatResponse, parse_finish_reason, parse_tool_calls

from capability_cache import AgentCapability
from orchestrator import agent_loop, chat_flow, runtime
from orchestrator.models import ConversationRequest
from workflow_library.input_fields import describe_inputs
from workflow_library.registry import WorkflowRegistry

CONV = "conv-loop"


def _capability(skill_id: str, input_schema: Dict[str, Any], **kwargs: Any) -> AgentCapability:
    return AgentCapability(
        agent_id="test-agent",
        agent_name="Test Agent",
        agent_url="http://backend:8000/a2a/test-agent",
        skill_id=skill_id,
        skill_name=skill_id.replace("_", " ").title(),
        description=f"{skill_id} skill",
        input_schema=input_schema,
        **kwargs,
    )


CREATE_SVG = _capability(
    "create_svg_artifact",
    {
        "type": "object",
        "properties": {
            "word": {"type": "string"},
            "color": {"type": "string"},
            "background_color": {"type": "string"},
        },
        "required": ["word"],
    },
)
CONVERT_PNG = _capability(
    "convert_svg_to_png",
    {
        "type": "object",
        "properties": {
            "artifact_id": {"type": "string", "description": "SVG to convert.", "x_artifact_ref": "single"},
            "artifacts": {"type": "array"},
        },
        "required": ["artifact_id"],
    },
)
THERMAL = _capability(
    "analyze_thermal",
    {
        "type": "object",
        "properties": {
            "material_id": {"type": "string"},
            "temperature_c": {"type": "number", "description": "Operating temperature."},
        },
        "required": ["material_id", "temperature_c"],
    },
)
REVIEW = _capability(
    "review_document",
    {"type": "object", "properties": {"title": {"type": "string"}}, "required": ["title"]},
    requires_approval=True,
)
CAPABILITIES = [CREATE_SVG, CONVERT_PNG, THERMAL, REVIEW]


def tool_call(name: str, arguments: Dict[str, Any], call_id: str) -> Dict[str, Any]:
    return {"id": call_id, "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}


def reply(text: str = "", calls: List[Dict[str, Any]] = ()) -> Dict[str, Any]:
    message: Dict[str, Any] = {"role": "assistant", "content": text or None}
    if calls:
        message["tool_calls"] = list(calls)
    # Some providers report "stop" alongside tool calls; the loop must not care.
    return {"choices": [{"message": message, "finish_reason": "stop"}]}


class ScriptedLLM:
    """Stands in for ``runtime.create_llm()``; each ``medium`` call pops one step."""

    def __init__(self, script: List[Any]):
        self.script = list(script)
        self.requests: List[Dict[str, Any]] = []
        self.medium_clients: List[int] = []  # which created client served each medium call
        self._created = 0

    def __call__(self, *args: Any, **kwargs: Any) -> "_ScriptedClient":
        self._created += 1
        return _ScriptedClient(self, self._created)

    async def medium(self, client: int, messages: List[Dict[str, Any]], **kwargs: Any) -> ChatResponse:
        assert kwargs.get("tool_choice") == "auto"
        self.medium_clients.append(client)
        request = {
            "messages": copy.deepcopy(messages),
            "tools": {tool.name: tool for tool in kwargs.get("tools", [])},
        }
        self.requests.append(request)
        step = self.script.pop(0)
        raw = step(request) if callable(step) else step
        return ChatResponse(
            text=raw["choices"][0]["message"].get("content") or "",
            model_alias="medium",
            provider_model=None,
            usage=None,
            raw=raw,
            tool_calls=parse_tool_calls(raw),
            finish_reason=parse_finish_reason(raw),
        )


class _ScriptedClient:
    def __init__(self, llm: ScriptedLLM, index: int):
        self.llm = llm
        self.index = index

    async def __aenter__(self) -> "_ScriptedClient":
        return self

    async def __aexit__(self, *args: Any) -> None:
        return None

    async def medium(self, messages: List[Dict[str, Any]], **kwargs: Any) -> ChatResponse:
        return await self.llm.medium(self.index, messages, **kwargs)

    async def small(self, *args: Any, **kwargs: Any) -> SimpleNamespace:
        return SimpleNamespace(text="Test title")


@pytest.fixture
def harness(monkeypatch):
    store: Dict[str, Any] = {}
    invocations: List[tuple] = []
    results: Dict[str, Callable[[Dict[str, Any]], Any]] = {}
    capabilities = list(CAPABILITIES)
    llms: List[ScriptedLLM] = []

    def save(conv_id: str, state: Dict[str, Any]) -> None:
        # Round-trip through JSON: persisted state must be serializable.
        store[conv_id] = json.loads(json.dumps(state))

    async def get_capabilities():
        return capabilities

    async def fake_invoke(skill_id, params, conversation_id, emit_status=True):
        invocations.append((skill_id, copy.deepcopy(params)))
        outcome = results[skill_id](params)  # may raise, like a broken transport
        if inspect.isawaitable(outcome):
            outcome = await outcome
        return {"skill_id": skill_id, **outcome}

    monkeypatch.setattr(chat_flow, "get_conversation", lambda conv_id: copy.deepcopy(store.get(conv_id)))
    monkeypatch.setattr(chat_flow, "store_conversation", save)
    monkeypatch.setattr(runtime, "store_status_update", lambda *args, **kwargs: None)
    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", False)
    monkeypatch.setattr(agent_loop, "get_capability_cache", lambda: SimpleNamespace(get_capabilities=get_capabilities))
    monkeypatch.setattr(agent_loop, "invoke_skill", fake_invoke)

    def script(steps: List[Any]) -> ScriptedLLM:
        llm = ScriptedLLM(steps)
        llms.append(llm)
        monkeypatch.setattr(runtime, "create_llm", llm)
        return llm

    yield SimpleNamespace(
        store=store, invocations=invocations, results=results, capabilities=capabilities, script=script
    )
    for llm in llms:
        assert llm.script == [], f"{len(llm.script)} scripted LLM step(s) never ran"


def send(**kwargs: Any):
    return asyncio.run(chat_flow.chat(ConversationRequest(conversation_id=CONV, **kwargs)))


def assert_transcript_valid(messages: List[Dict[str, Any]]) -> None:
    """Every tool call is answered exactly once, in order, before the next turn."""
    open_ids: List[str] = []
    for message in messages:
        # Only a pure tool-call turn may omit content.
        assert message.get("content") or message.get("tool_calls"), message
        if message["role"] == "tool":
            assert open_ids and message["tool_call_id"] == open_ids.pop(0)
            continue
        assert not open_ids, f"unanswered tool calls before {message['role']}"
        if message["role"] == "assistant":
            open_ids = [call["id"] for call in message.get("tool_calls") or []]
    assert not open_ids


def svg_result(params: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "result": {
            "status": "success",
            "message": f"SVG artifact created with word {params['word']}.",
            "artifacts": [
                {
                    "artifact_id": "svg-1",
                    "name": "popelnase.svg",
                    "mime_type": "image/svg+xml",
                    "description": "SVG with the word.",
                    "uri": "deeplynx://organizations/1/projects/1/items/1",
                }
            ],
        }
    }


def png_result(params: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "result": {
            "status": "success",
            "message": "Converted to PNG.",
            "artifacts": [
                {
                    "artifact_id": "png-1",
                    "name": "popelnase.png",
                    "mime_type": "image/png",
                    "uri": "deeplynx://organizations/1/projects/1/items/2",
                }
            ],
        }
    }


# --------------------------------------------------------------------------- #
# Chaining
# --------------------------------------------------------------------------- #


def test_png_request_chains_two_skills_through_produced_artifact(harness) -> None:
    harness.results.update(create_svg_artifact=svg_result, convert_svg_to_png=png_result)

    def second_turn(request):
        tool_message = request["messages"][-1]
        assert tool_message["role"] == "tool"
        assert json.loads(tool_message["content"])["artifacts"][0]["artifact_id"] == "svg-1"
        assert "svg-1: popelnase.svg" in request["messages"][0]["content"]
        return reply(calls=[tool_call("convert_svg_to_png", {"artifact_id": "svg-1"}, "c2")])

    llm = harness.script(
        [
            reply(calls=[tool_call("create_svg_artifact", {"word": "Popelnase"}, "c1")]),
            second_turn,
            reply("Here is popelnase.png."),
        ]
    )

    response = send(query="Create a PNG image with the word Popelnase")

    assert response.status == "completed"
    assert response.report == "Here is popelnase.png."
    assert [skill for skill, _ in harness.invocations] == ["create_svg_artifact", "convert_svg_to_png"]
    png_params = harness.invocations[1][1]
    assert png_params["artifact_id"] == "svg-1"
    assert [a["artifact_id"] for a in png_params["artifacts"]] == ["svg-1"]
    assert set(response.tool_results) == {"create_svg_artifact", "convert_svg_to_png"}
    assert len(llm.requests) == 3
    assert len(set(llm.medium_clients)) == 1  # one client for all three LLM turns

    state = harness.store[CONV]
    assert_transcript_valid(state["llm_messages"])
    assert [a["artifact_id"] for a in state["context"]["artifacts"]] == ["svg-1", "png-1"]
    assert state["final_report"] == "Here is popelnase.png."
    assert state["conversation_history"][-1]["tool_inputs"]["create_svg_artifact"] == {"word": "Popelnase"}


def test_explicit_steps_pass_literal_parameters(harness) -> None:
    harness.results.update(create_svg_artifact=svg_result, convert_svg_to_png=png_result)
    harness.script(
        [
            reply(
                calls=[
                    tool_call(
                        "create_svg_artifact",
                        {"word": "Popelnase", "color": "green", "background_color": "brown"},
                        "c1",
                    )
                ]
            ),
            reply(calls=[tool_call("convert_svg_to_png", {"artifact_id": "svg-1"}, "c2")]),
            reply("Done."),
        ]
    )

    response = send(
        query="Create an image with the word Popelnase in green on a brown background, then convert it to png"
    )

    assert response.status == "completed"
    assert harness.invocations[0][1]["color"] == "green"
    assert harness.invocations[0][1]["background_color"] == "brown"


def test_independent_calls_in_one_turn_all_run_and_answer_in_order(harness) -> None:
    harness.results.update(
        analyze_thermal=lambda params: {"result": {"answer": f"{params['material_id']} ok"}},
    )
    llm = harness.script(
        [
            reply(
                calls=[
                    tool_call("analyze_thermal", {"material_id": "SS316", "temperature_c": 500}, "a"),
                    tool_call("analyze_thermal", {"material_id": "SS347", "temperature_c": 500}, "b"),
                ]
            ),
            reply("Both analyzed."),
        ]
    )

    response = send(query="Compare thermal behavior of SS316 and SS347 at 500 C")

    assert response.status == "completed"
    assert sorted(params["material_id"] for _, params in harness.invocations) == ["SS316", "SS347"]
    tool_messages = [m for m in llm.requests[1]["messages"] if m["role"] == "tool"]
    assert [m["tool_call_id"] for m in tool_messages] == ["a", "b"]
    assert sorted((key, result["answer"]) for key, result in response.tool_results.items()) == [
        ("analyze_thermal", "SS316 ok"),
        ("analyze_thermal#2", "SS347 ok"),
    ]
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


def test_independent_calls_run_concurrently(harness) -> None:
    barrier = asyncio.Barrier(2)

    async def meet(params):
        # A sequential batch would leave the first call waiting here forever.
        await asyncio.wait_for(barrier.wait(), timeout=2)
        return {"result": {"answer": f"{params['material_id']} ok"}}

    harness.results.update(analyze_thermal=meet)
    harness.script(
        [
            reply(
                calls=[
                    tool_call("analyze_thermal", {"material_id": "SS316", "temperature_c": 500}, "a"),
                    tool_call("analyze_thermal", {"material_id": "SS347", "temperature_c": 500}, "b"),
                ]
            ),
            reply("Both analyzed."),
        ]
    )

    assert send(query="Compare SS316 and SS347 at 500 C").status == "completed"


def test_one_failing_call_does_not_sink_its_sibling(harness, caplog) -> None:
    def thermal(params):
        if params["material_id"] == "SS347":
            raise KeyError("transport lost")
        return {"result": {"answer": "SS316 ok"}}

    def sees_both(request):
        results = {m["tool_call_id"]: json.loads(m["content"]) for m in request["messages"] if m["role"] == "tool"}
        assert results["a"]["status"] == "succeeded"
        assert results["b"]["status"] == "failed"
        assert "transport lost" in results["b"]["error"]
        return reply("SS316 is fine; SS347 could not be analyzed.")

    harness.results.update(analyze_thermal=thermal)
    harness.script(
        [
            reply(
                calls=[
                    tool_call("analyze_thermal", {"material_id": "SS316", "temperature_c": 500}, "a"),
                    tool_call("analyze_thermal", {"material_id": "SS347", "temperature_c": 500}, "b"),
                ]
            ),
            sees_both,
        ]
    )

    with caplog.at_level(logging.ERROR, logger="orchestrator.agent_loop"):
        response = send(query="Compare SS316 and SS347 at 500 C")

    assert response.status == "completed"
    assert response.tool_results == {"analyze_thermal": {"answer": "SS316 ok"}}
    failures = [r for r in caplog.records if r.name == "orchestrator.agent_loop" and r.levelno == logging.ERROR]
    assert len(failures) == 1 and failures[0].exc_info is not None
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


def test_repeated_skill_keeps_every_result_in_the_turn(harness) -> None:
    outcomes = iter([{"result": {"answer": "SS316 ok"}}, {"error": "agent unavailable"}])
    harness.results.update(analyze_thermal=lambda params: next(outcomes))
    harness.script(
        [
            reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316", "temperature_c": 500}, "a")]),
            reply(calls=[tool_call("analyze_thermal", {"material_id": "SS347", "temperature_c": 500}, "b")]),
            reply("SS316 is fine; SS347 failed."),
        ]
    )

    response = send(query="Analyze SS316, then SS347")

    assert response.tool_results == {
        "analyze_thermal": {"answer": "SS316 ok"},
        "analyze_thermal#2": {"error": "agent unavailable"},
    }


def test_call_without_a_provider_id_keeps_its_result(harness) -> None:
    harness.results.update(create_svg_artifact=svg_result)

    def sees_result(request):
        assistant = next(m for m in request["messages"] if m.get("tool_calls"))
        call_id = assistant["tool_calls"][0]["id"]
        assert call_id
        tool_message = request["messages"][-1]
        assert tool_message["tool_call_id"] == call_id
        assert json.loads(tool_message["content"])["status"] == "succeeded"
        return reply("Created the SVG.")

    harness.script([reply(calls=[tool_call("create_svg_artifact", {"word": "x"}, "")]), sees_result])

    assert send(query="Make an SVG").status == "completed"
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


def test_conversational_message_answers_without_skills(harness) -> None:
    harness.script([reply("Hello! How can I help?")])

    response = send(query="hi")

    assert response.status == "answer"
    assert response.response_text == "Hello! How can I help?"
    assert harness.invocations == []


# --------------------------------------------------------------------------- #
# Validation feedback to the model
# --------------------------------------------------------------------------- #


def test_unknown_artifact_reference_is_returned_to_the_model(harness) -> None:
    def sees_error(request):
        content = json.loads(request["messages"][-1]["content"])
        assert content["status"] == "failed"
        assert "Unknown artifact_id nope" in content["error"]
        return reply("There is no SVG to convert yet.")

    harness.script([reply(calls=[tool_call("convert_svg_to_png", {"artifact_id": "nope"}, "c1")]), sees_error])

    response = send(query="Convert my SVG to PNG")

    assert response.status == "answer"
    assert harness.invocations == []


def test_missing_artifact_reference_is_returned_to_the_model_not_asked(harness) -> None:
    def sees_error(request):
        content = json.loads(request["messages"][-1]["content"])
        assert content["status"] == "failed"
        assert "artifact_id" in content["error"] and "artifact catalog" in content["error"]
        return reply("There is no SVG to convert yet.")

    harness.script([reply(calls=[tool_call("convert_svg_to_png", {}, "c1")]), sees_error])

    response = send(query="Convert it to PNG")

    assert response.status == "answer"
    assert harness.invocations == []


def test_form_answers_are_validated_before_the_call_runs() -> None:
    # A form field that names an artifact (as a workflow form may) is checked like a model argument.
    spec = agent_loop._skill_spec("convert_svg_to_png", CONVERT_PNG)
    spec = agent_loop.ToolSpec(**{**spec.__dict__, "user_required": ("artifact_id",), "runtime_required": ()})
    state: Dict[str, Any] = {
        "context": {},
        "pending_calls": [
            {
                "id": "c1",
                "name": spec.name,
                "kind": "skill",
                "arguments": {},
                "status": "needs_args",
                "missing": ["artifact_id"],
            }
        ],
    }

    agent_loop.apply_answers(state, {spec.name: spec}, {"artifact_id": "not-a-real-artifact"})

    call = state["pending_calls"][0]
    assert call["status"] == "done"
    assert "Unknown artifact_id not-a-real-artifact" in json.loads(call["content"])["error"]


def test_schema_violation_is_returned_to_the_model(harness) -> None:
    def sees_error(request):
        content = json.loads(request["messages"][-1]["content"])
        assert "temperature_c" in content["error"]
        return reply("Please give a numeric temperature.")

    harness.script(
        [
            reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316", "temperature_c": "hot"}, "c1")]),
            sees_error,
        ]
    )

    assert send(query="Analyze SS316 when hot").status == "answer"
    assert harness.invocations == []


def test_missing_runtime_input_sends_the_model_upstream_instead_of_asking(harness) -> None:
    harness.capabilities.append(
        _capability(
            "generate_mesh",
            {
                "type": "object",
                "properties": {
                    "geometry_id": {"type": "string", "x_input_source": "runtime"},
                    "element_size": {"type": "number"},
                },
                "required": ["geometry_id", "element_size"],
            },
        )
    )

    def sees_error(request):
        content = json.loads(request["messages"][-1]["content"])
        assert content["status"] == "failed"
        assert "geometry_id" in content["error"]
        assert "call the upstream skill first" in content["error"]
        return reply("I need a geometry first.")

    harness.script([reply(calls=[tool_call("generate_mesh", {"element_size": 0.5}, "c1")]), sees_error])

    response = send(query="Mesh it at 0.5")

    assert response.status == "answer"
    assert not response.followup_questions
    assert harness.invocations == []


def test_unknown_tool_and_bad_json_are_returned_to_the_model(harness) -> None:
    def sees_errors(request):
        first, second = [json.loads(m["content"]) for m in request["messages"] if m["role"] == "tool"]
        assert "Unknown tool" in first["error"]
        assert "not valid JSON" in second["error"]
        return reply("Sorry.")

    bad_json = {"id": "c2", "type": "function", "function": {"name": "create_svg_artifact", "arguments": "{oops"}}
    harness.script([reply(calls=[tool_call("teleport", {}, "c1"), bad_json]), sees_errors])

    assert send(query="do things").status == "answer"


# --------------------------------------------------------------------------- #
# Pauses and resumption
# --------------------------------------------------------------------------- #


def test_missing_user_input_pauses_for_a_typed_form_then_runs(harness) -> None:
    harness.results.update(analyze_thermal=lambda params: {"result": {"answer": "Fatigue margin OK."}})
    llm = harness.script(
        [
            reply("I need the operating temperature.", [tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")]),
            reply("Fatigue margin is OK at 550 C."),
        ]
    )

    first = send(query="Analyze thermal fatigue for SS316")

    assert first.status == "needs_info"
    assert first.message == "I need the operating temperature."
    assert [(q["field"], q["type"]) for q in first.followup_questions] == [("temperature_c", "number")]
    assert harness.invocations == []
    assert harness.store[CONV]["missing_info"] == ["temperature_c"]

    second = send(followup_answers={"temperature_c": "550"})

    assert second.status == "completed"
    assert harness.invocations[0][1]["temperature_c"] == 550.0
    assert len(llm.requests) == 2
    assert_transcript_valid(harness.store[CONV]["llm_messages"])
    assert harness.store[CONV]["missing_info"] == []


def test_unparseable_number_asks_again(harness) -> None:
    harness.script([reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")])])

    send(query="Analyze thermal fatigue for SS316")
    response = send(followup_answers={"temperature_c": "ten"})

    assert response.status == "needs_info"
    assert [q["field"] for q in response.followup_questions] == ["temperature_c"]
    (question,) = response.followup_questions
    assert question["description"] == "The value you sent isn't a number. Operating temperature."
    assert harness.invocations == []


def test_a_blank_answer_is_asked_again_without_a_reason(harness) -> None:
    harness.script([reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")])])

    send(query="Analyze thermal fatigue for SS316")
    response = send(followup_answers={"temperature_c": "  "})

    (question,) = response.followup_questions
    assert question["description"] == "Operating temperature."


def test_coerce_answer_treats_unparseable_values_as_absent() -> None:
    assert agent_loop.coerce_answer("550", "number") == 550.0
    assert agent_loop.coerce_answer("ten", "number") is None
    assert agent_loop.coerce_answer("2.5", "integer") is None
    assert agent_loop.coerce_answer("3", "integer") == 3


@pytest.mark.parametrize(
    ("value", "kind", "expected"),
    [
        pytest.param(10**400, "number", None, id="int-too-large-for-float"),
        pytest.param(10**400, "integer", 10**400, id="large-int-kept"),
        pytest.param("9007199254740993", "integer", 9007199254740993, id="integer-string-past-2**53"),
        pytest.param(" 42 ", "integer", 42, id="integer-string-padded"),
        pytest.param("3.0", "integer", 3, id="whole-float-string"),
        pytest.param("1" + "0" * 400, "number", None, id="number-string-overflows-to-inf"),
        pytest.param("nan", "number", None, id="nan"),
        pytest.param(True, "integer", None, id="bool"),
    ],
)
def test_coerce_answer_keeps_integers_exact_and_never_raises(value, kind, expected) -> None:
    assert agent_loop.coerce_answer(value, kind) == expected


@pytest.mark.parametrize("required", [("a.b", "a"), ("a", "a.b")], ids=["leaf-first", "parent-first"])
def test_start_values_fills_a_parent_and_its_leaf_from_one_object(required) -> None:
    spec = agent_loop.ToolSpec(
        name="w",
        kind="workflow",
        target="w",
        label="w",
        agent_name="",
        description="",
        parameters={},
        user_required=required,
    )
    values = {"a": {"b": 1, "c": 2}}

    inputs, extra = agent_loop.start_values(spec, values)

    assert inputs == {"a.b": 1, "a": {"b": 1, "c": 2}}
    assert extra == {}
    assert values == {"a": {"b": 1, "c": 2}}  # the sent values are not changed


@pytest.mark.parametrize("answer", [True, "2.5"])
def test_skill_follow_up_asks_again_for_a_value_that_is_not_an_integer(harness, answer) -> None:
    # coerce_answer serves every follow-up form, not only workflow starts.
    harness.capabilities.append(
        _capability(
            "count_cycles",
            {"type": "object", "properties": {"cycles": {"type": "integer"}}, "required": ["cycles"]},
        )
    )
    harness.script([reply(calls=[tool_call("count_cycles", {}, "c1")])])

    send(query="Count the cycles")
    response = send(followup_answers={"cycles": answer})

    assert response.status == "needs_info"
    assert [q["field"] for q in response.followup_questions] == ["cycles"]
    assert response.followup_questions[0]["description"] == "The value you sent isn't a whole number."
    (paused,) = harness.store[CONV]["pending_calls"]
    assert paused["status"] == "needs_args"
    assert harness.invocations == []


def test_resume_sends_a_bounded_transcript(harness) -> None:
    harness.results.update(analyze_thermal=lambda params: {"result": {"answer": "OK."}})
    llm = harness.script(
        [reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")]), reply("OK at 550 C.")]
    )
    send(query="Analyze SS316")
    # Earlier turns pile up in storage (other turns' messages merge back in).
    old_turns = [
        message
        for index in range(60)
        for message in ({"role": "user", "content": f"q{index}"}, {"role": "assistant", "content": f"a{index}"})
    ]
    harness.store[CONV]["llm_messages"] = old_turns + harness.store[CONV]["llm_messages"]

    assert send(followup_answers={"temperature_c": "550"}).status == "completed"

    sent = llm.requests[-1]["messages"]
    assert len(sent) <= agent_loop.MAX_TRANSCRIPT_MESSAGES + 1  # plus the system prompt
    assert sent[1]["role"] == "user"
    assert_transcript_valid(sent[1:])


def test_approval_required_skill_waits_for_approval(harness) -> None:
    harness.results.update(review_document=lambda params: {"result": {"answer": "Reviewed."}})
    harness.script([reply(calls=[tool_call("review_document", {"title": "SAR"}, "c1")]), reply("Review complete.")])

    first = send(query="Review the SAR")

    assert first.status == "plan_ready"
    assert first.plan["skills"] == ["review_document"]
    assert first.plan["steps"][0]["description"] == 'review_document(title="SAR")'
    assert harness.store[CONV]["awaiting_approval"] is True
    assert harness.invocations == []

    second = send(plan_approved=True)

    assert second.status == "completed"
    assert [skill for skill, _ in harness.invocations] == ["review_document"]
    assert harness.store[CONV]["awaiting_approval"] is False


def test_rejected_plan_closes_the_calls_without_running_them(harness) -> None:
    llm = harness.script([reply(calls=[tool_call("review_document", {"title": "SAR"}, "c1")])])

    send(query="Review the SAR")
    response = send(plan_rejected=True)

    assert response.status == "answer"
    assert harness.invocations == []
    state = harness.store[CONV]
    assert state["pending_calls"] == []
    assert json.loads(state["llm_messages"][-1]["content"])["status"] == "rejected"
    assert_transcript_valid(state["llm_messages"])
    assert len(llm.requests) == 1


def test_free_text_while_awaiting_approval_supersedes_the_calls(harness) -> None:
    def sees_reply(request):
        content = json.loads(request["messages"][-1]["content"])
        assert content["status"] == "not_executed"
        assert "use the draft instead" in content["message"]
        return reply("Understood, I'll wait for the draft.")

    harness.script([reply(calls=[tool_call("review_document", {"title": "SAR"}, "c1")]), sees_reply])

    send(query="Review the SAR")
    response = send(query="use the draft instead")

    assert response.status == "answer"
    assert harness.invocations == []
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


def test_specialist_input_required_resumes_the_same_task(harness) -> None:
    replies = iter(
        [
            {
                "input_required": {
                    "missing_inputs": [{"name": "units", "type": "string", "user_prompt": "Which units?"}],
                    "hint": "The thermal agent needs the unit system.",
                },
                "_a2a_context_id": "ctx-1",
                "_a2a_task_id": "task-1",
                "_task_graph_node_id": "node-1",
            },
            {"result": {"answer": "Done in SI."}},
        ]
    )
    harness.results.update(analyze_thermal=lambda params: next(replies))
    harness.script(
        [
            reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316", "temperature_c": 500}, "c1")]),
            reply("Analysis complete."),
        ]
    )

    first = send(query="Analyze SS316 at 500 C")

    assert first.status == "needs_info"
    assert first.message == "The thermal agent needs the unit system."
    assert first.followup_questions[0]["field"] == "units"

    second = send(followup_answers={"units": "SI"})

    assert second.status == "completed"
    resume_params = harness.invocations[1][1]
    assert resume_params["units"] == "SI"
    assert resume_params["_input_sources"]["units"] == "user"
    assert "provided_inputs" not in resume_params
    assert resume_params["_a2a_task_id"] == "task-1"
    assert resume_params["_a2a_context_id"] == "ctx-1"
    assert resume_params["_task_graph_node_id"] == "node-1"
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


def test_specialist_form_answers_are_recorded_and_shown_to_the_model(harness) -> None:
    replies = iter(
        [
            {
                "input_required": {
                    "missing_inputs": [
                        {"name": "rod_diameter_mm", "type": "number"},
                    ],
                },
                "_a2a_task_id": "task-1",
            },
            {"result": {"answer": "Done."}},
        ]
    )
    harness.results.update(analyze_thermal=lambda params: next(replies))

    def sees_inputs(request):
        content = json.loads(request["messages"][-1]["content"])
        assert content["inputs"] == {"rod_diameter_mm": 9.5}  # the model already has its own arguments
        assert content["input_sources"] == {
            "material_id": "model",
            "temperature_c": "model",
            "rod_diameter_mm": "user",
        }
        return reply("Analysis complete.")

    harness.script(
        [
            reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316", "temperature_c": 500}, "c1")]),
            sees_inputs,
        ]
    )

    send(query="Analyze SS316 at 500 C")
    response = send(followup_answers={"rod_diameter_mm": "9.5"})

    assert response.status == "completed"
    resumed = harness.invocations[1][1]
    # Answers are merged into the params the agent receives.
    assert resumed["rod_diameter_mm"] == 9.5
    recorded = harness.store[CONV]["conversation_history"][-1]["tool_inputs"]["analyze_thermal"]
    assert recorded == {"material_id": "SS316", "temperature_c": 500, "rod_diameter_mm": 9.5}


def test_input_sources_distinguish_model_user_and_context(harness) -> None:
    replies = iter(
        [
            {
                "input_required": {
                    "missing_inputs": [{"name": "units", "type": "string", "resolvable_from_context": True}],
                },
                "_a2a_task_id": "task-1",
            },
            {
                "input_required": {"missing_inputs": [{"name": "mesh", "type": "enum", "options": ["fine", "coarse"]}]},
                "_a2a_task_id": "task-1",
            },
            {"result": {"answer": "Done in SI."}},
        ]
    )
    harness.results.update(analyze_thermal=lambda params: next(replies))
    model_args = {"material_id": "SS316", "temperature_c": 500}

    def sees_sources(request):
        content = json.loads(request["messages"][-1]["content"])
        assert content["inputs"] == {"units": "SI", "mesh": "fine"}
        assert content["input_sources"] == {
            "material_id": "model",
            "temperature_c": "model",
            "units": "context",
            "mesh": "user",
        }
        return reply("Analysis complete.")

    harness.script([reply(calls=[tool_call("analyze_thermal", model_args, "c1")]), sees_sources])
    harness.store[CONV] = {"context": {"units": "SI"}}

    first = send(query="Analyze SS316 at 500 C")
    assert first.status == "needs_info"
    assert [q["field"] for q in first.followup_questions] == ["mesh"]

    response = send(followup_answers={"mesh": "fine"})

    assert response.status == "completed"
    filled, answered = harness.invocations[1][1], harness.invocations[2][1]
    assert filled["units"] == "SI"
    assert filled["_input_sources"] == {"material_id": "model", "temperature_c": "model", "units": "context"}
    assert (answered["units"], answered["mesh"]) == ("SI", "fine")
    assert answered["_input_sources"]["mesh"] == "user"


def test_tool_result_bounds_a_large_supplied_input(harness) -> None:
    replies = iter(
        [
            {
                "input_required": {
                    "missing_inputs": [{"name": "notes", "type": "string", "resolvable_from_context": True}]
                },
                "_a2a_task_id": "task-1",
            },
            {"result": {"answer": "Done."}},
        ]
    )
    harness.results.update(analyze_thermal=lambda params: next(replies))

    def sees_bounded_inputs(request):
        content = json.loads(request["messages"][-1]["content"])
        assert len(content["inputs"]) < agent_loop.SUMMARY_CHARS + 100
        assert "truncated" in content["inputs"]
        assert content["input_sources"]["notes"] == "context"
        return reply("Analysis complete.")

    harness.script(
        [
            reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316", "temperature_c": 500}, "c1")]),
            sees_bounded_inputs,
        ]
    )
    harness.store[CONV] = {"context": {"notes": "x" * 10_000}}

    assert send(query="Analyze SS316 at 500 C").status == "completed"
    assert harness.invocations[1][1]["notes"] == "x" * 10_000  # the agent still gets all of it


def test_tool_result_omits_sources_when_the_model_supplied_everything(harness) -> None:
    harness.results.update(analyze_thermal=lambda params: {"result": {"answer": "Done."}})

    def sees_plain_result(request):
        content = json.loads(request["messages"][-1]["content"])
        assert "inputs" not in content and "input_sources" not in content
        return reply("Analysis complete.")

    harness.script(
        [
            reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316", "temperature_c": 500}, "c1")]),
            sees_plain_result,
        ]
    )

    assert send(query="Analyze SS316 at 500 C").status == "completed"
    assert harness.invocations[0][1]["_input_sources"] == {"material_id": "model", "temperature_c": "model"}


def test_ask_user_accepts_a_free_text_answer(harness) -> None:
    def sees_answer(request):
        assert json.loads(request["messages"][-1]["content"]) == {"status": "answered", "reply": "Option B"}
        return reply("Going with option B.")

    harness.script(
        [
            reply(
                calls=[
                    tool_call(
                        "ask_user",
                        {"questions": [{"field": "approach", "question": "A or B?", "options": ["A", "B"]}]},
                        "c1",
                    )
                ]
            ),
            sees_answer,
        ]
    )

    first = send(query="Pick an approach for me")
    assert first.status == "needs_info"
    assert first.followup_questions == [
        {"field": "approach", "question": "A or B?", "type": "select", "options": ["A", "B"]}
    ]

    assert send(query="Option B").status == "answer"


def test_ask_user_follow_up_marked_optional_is_optional(harness) -> None:
    """A follow-up the model marks required=false (it applies to only some answers of
    another question) must not block the form."""
    questions = [
        {"field": "mode", "question": "How?", "options": ["relative", "Other"]},
        {"field": "detail", "question": "If Other, describe how to sample POWER:", "required": False},
    ]
    harness.script([reply(calls=[tool_call("ask_user", {"questions": questions}, "c1")])])

    first = send(query="Run it")
    assert first.status == "needs_info"
    by_field = {q["field"]: q for q in first.followup_questions}
    assert "required" not in by_field["mode"]  # required by default
    assert by_field["detail"]["required"] is False


@pytest.mark.parametrize(
    "question",
    [
        "Which case?",
        "When should the run start?",
        "If the run fails, should it retry?",
        "Unless you object, which solver?",
        "If Other, describe how to sample POWER:",  # wording alone never makes it optional
    ],
)
def test_ask_user_questions_stay_required_without_explicit_flag(harness, question) -> None:
    questions = [{"field": "q", "question": question}]
    harness.script([reply(calls=[tool_call("ask_user", {"questions": questions}, "c1")])])
    assert "required" not in send(query="Run it").followup_questions[0]


@pytest.mark.parametrize("flag", [True, "false", 0, None])
def test_ask_user_only_literal_false_makes_a_question_optional(harness, flag) -> None:
    questions = [{"field": "q", "question": "Any extra notes?", "required": flag}]
    harness.script([reply(calls=[tool_call("ask_user", {"questions": questions}, "c1")])])
    assert "required" not in send(query="Run it").followup_questions[0]


def test_ask_user_blank_optional_answer_reaches_the_model(harness) -> None:
    """A form submitted with the optional follow-up left blank still answers ask_user;
    the model sees the blank as an empty string next to the chosen option."""

    def sees_answers(request):
        assert json.loads(request["messages"][-1]["content"]) == {
            "status": "answered",
            "answers": {"mode": "relative", "detail": ""},
        }
        return reply("Sampling POWER relatively.")

    questions = [
        {"field": "mode", "question": "How?", "options": ["relative", "Other"]},
        {"field": "detail", "question": "If Other, describe it:", "required": False},
    ]
    harness.script([reply(calls=[tool_call("ask_user", {"questions": questions}, "c1")]), sees_answers])

    assert send(query="Run it").status == "needs_info"
    second = send(followup_answers={"mode": "relative", "detail": ""})
    assert second.status == "answer"
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


UPLOADED_REPORT = {
    "artifact_id": "up-1",
    "name": "report.csv",
    "description": "Uploaded CSV.",
    "uri": "deeplynx://organizations/1/projects/1/items/9",
    "mime_type": "text/csv",
    "metadata": {"source": "user-upload"},
}


@pytest.mark.parametrize(
    "files, note",
    [
        (
            {"newly_uploaded_artifact_ids": ["up-1"], "artifacts": [UPLOADED_REPORT]},
            "[Files uploaded with this message: up-1 (report.csv)]",
        ),
        ({"received_files": [{"name": "big.bin"}]}, "[Files received but not stored: big.bin]"),
    ],
    ids=["uploaded", "received-not-stored"],
)
def test_reply_to_ask_user_names_the_upload(harness, files, note) -> None:
    def sees_upload(request):
        content = json.loads(request["messages"][-1]["content"])
        assert content["status"] == "answered"
        assert content["reply"].startswith("here it is")
        assert content["reply"].endswith(note)
        return reply("Got the report.")

    harness.script(
        [
            reply(calls=[tool_call("ask_user", {"questions": [{"field": "file", "question": "Which file?"}]}, "c1")]),
            sees_upload,
        ]
    )

    assert send(query="Analyze my data").status == "needs_info"

    response = send(query="here it is", **files)
    assert response.status == "answer"


def test_superseding_reply_names_the_upload(harness) -> None:
    def sees_upload(request):
        content = json.loads(request["messages"][-1]["content"])
        assert content["status"] == "not_executed"
        assert content["message"].startswith("Not executed: the user replied instead:")
        assert "up-1 (report.csv)" in content["message"]
        return reply("I'll use the uploaded report.")

    harness.script([reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")]), sees_upload])

    assert send(query="Analyze thermal fatigue for SS316").status == "needs_info"

    response = send(query="use this file instead", newly_uploaded_artifact_ids=["up-1"], artifacts=[UPLOADED_REPORT])

    assert response.status == "answer"
    assert harness.invocations == []
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


@pytest.mark.parametrize(
    "files, expected",
    [
        (
            {"newly_uploaded_artifact_ids": ["up-1"], "artifacts": [UPLOADED_REPORT]},
            "Summarize this\n\n[Files uploaded with this message: up-1 (report.csv)]",
        ),
        ({"received_files": [{"name": "big.bin"}]}, "Summarize this\n\n[Files received but not stored: big.bin]"),
        ({}, "Summarize this"),
    ],
    ids=["uploaded", "received-not-stored", "no-files"],
)
def test_new_turn_upload_note_unchanged(harness, files, expected) -> None:
    def sees_message(request):
        assert request["messages"][-1] == {"role": "user", "content": expected}
        return reply("Done.")

    harness.script([sees_message])

    assert send(query="Summarize this", **files).status == "answer"


def test_reply_without_upload_to_ask_user_adds_no_note(harness) -> None:
    def sees_answer(request):
        assert json.loads(request["messages"][-1]["content"]) == {"status": "answered", "reply": "the quarterly one"}
        return reply("Using the quarterly report.")

    harness.script(
        [
            reply(calls=[tool_call("ask_user", {"questions": [{"field": "file", "question": "Which file?"}]}, "c1")]),
            sees_answer,
        ]
    )

    assert send(query="Analyze my data").status == "needs_info"
    assert send(query="the quarterly one").status == "answer"


def test_turn_limit_ends_with_an_error_and_a_valid_transcript(harness, monkeypatch) -> None:
    monkeypatch.setattr(agent_loop, "MAX_LLM_TURNS", 2)
    harness.results.update(create_svg_artifact=svg_result)
    harness.script([reply(calls=[tool_call("create_svg_artifact", {"word": "x"}, f"c{i}")]) for i in range(2)])

    response = send(query="loop forever")

    assert response.status == "error"
    assert "Stopped after 2" in response.message
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


def test_next_user_turn_sees_previous_results(harness) -> None:
    harness.results.update(create_svg_artifact=svg_result)
    llm = harness.script(
        [
            reply(calls=[tool_call("create_svg_artifact", {"word": "Popelnase"}, "c1")]),
            reply("Created the SVG."),
            reply("It contains the word Popelnase."),
        ]
    )

    send(query="Make an SVG with Popelnase")
    response = send(query="What word is in it?")

    assert response.status == "answer"
    history = llm.requests[2]["messages"]
    assert history[-1] == {"role": "user", "content": "What word is in it?"}
    assert any(m["role"] == "tool" and "svg-1" in m["content"] for m in history)


def test_follow_up_sees_inputs_of_a_call_trimmed_from_the_transcript(harness) -> None:
    harness.results.update(create_svg_artifact=svg_result)
    unrelated = 40  # 80 messages: the authoring call falls out of the transcript

    def sees_old_inputs(request):
        assert not any("create_svg_artifact" in json.dumps(m.get("tool_calls")) for m in request["messages"][1:])
        assert '- create_svg_artifact: {"word": "valve", "color": "chartreuse"}' in request["messages"][0]["content"]
        return reply("Redoing it.")

    harness.script(
        [
            reply(calls=[tool_call("create_svg_artifact", {"word": "valve", "color": "chartreuse"}, "c1")]),
            reply("Created."),
            *[reply(f"Answer {i}.") for i in range(unrelated)],
            sees_old_inputs,
        ]
    )

    send(query="Make a chartreuse valve SVG")
    for i in range(unrelated):
        send(query=f"Unrelated question {i}")
    response = send(query="Redo the valve with 6 holes")

    assert response.message == "Redoing it."  # an assertion inside the step would fail the turn


def test_partly_supported_request_waits_for_consent_before_running(harness) -> None:
    # Planning Operation Coverage Contract: no supported subset runs without consent.
    harness.results.update(create_svg_artifact=svg_result)

    def names_the_gap(request):
        assert "Do not run the supported part until the user agrees" in request["messages"][0]["content"]
        return reply("I can make the SVG, but no skill can etch it. Make only the SVG?")

    harness.script(
        [
            names_the_gap,
            reply(calls=[tool_call("create_svg_artifact", {"word": "valve"}, "c1")]),
            reply("Created."),
        ]
    )

    first = send(query="Make a valve SVG and laser-etch it")
    assert (first.status, harness.invocations) == ("answer", [])
    assert first.message.endswith("Make only the SVG?")  # an assertion inside the step would fail the turn

    assert send(query="Yes, just the SVG").status == "completed"
    assert [skill for skill, _ in harness.invocations] == ["create_svg_artifact"]


def test_recent_skill_inputs_keeps_the_newest_call_per_skill(harness) -> None:
    catalog = asyncio.run(agent_loop.build_tool_catalog())
    state = {
        "conversation_history": [
            {"role": "assistant", "tool_inputs": {"create_svg_artifact": {"word": "old"}}},
            {"role": "user", "content": "again"},
            {
                "role": "assistant",
                "tool_inputs": {
                    "create_svg_artifact": {"word": "first"},
                    "create_svg_artifact#2": {"word": "second", "artifacts": [{"artifact_id": "a"}]},
                    "analyze_thermal": {"material_id": "SS316"},
                },
            },
        ]
    }

    assert agent_loop.recent_skill_inputs(state, catalog) == [
        '- create_svg_artifact: {"word": "second"}',
        '- analyze_thermal: {"material_id": "SS316"}',
    ]


def test_recent_skill_inputs_keep_only_fields_the_current_schema_declares(harness) -> None:
    harness.capabilities.append(
        _capability(
            "mesh_part",
            {
                "type": "object",
                "properties": {
                    "geometry": {"type": "object", "properties": {"radius": {"type": "number"}}},
                    "holes": {"type": "array", "items": {"type": "object", "properties": {"d": {"type": "number"}}}},
                    "options": {"type": "object"},
                },
            },
        )
    )
    catalog = asyncio.run(agent_loop.build_tool_catalog())
    state = {
        "conversation_history": [
            {
                "role": "assistant",
                "tool_inputs": {
                    # The skill has since dropped step_artifact_id.
                    "convert_svg_to_png": {"artifact_id": "svg-1", "step_artifact_id": "svg-0"},
                    "retired_skill": {"x": 1},
                    "mesh_part": {
                        "geometry": {"radius": 2, "units": "mm"},
                        "holes": [{"d": 1, "depth": 3}],
                        "options": {"refine": True},
                    },
                },
            },
        ]
    }

    assert agent_loop.recent_skill_inputs(state, catalog) == [
        '- convert_svg_to_png: {"artifact_id": "svg-1"}',
        '- mesh_part: {"geometry": {"radius": 2}, "holes": [{"d": 1}], "options": {"refine": true}}',
    ]


# --------------------------------------------------------------------------- #
# Tool catalog
# --------------------------------------------------------------------------- #


def test_empty_final_answer_is_an_error_not_a_broken_transcript(harness) -> None:
    harness.script([reply("")])

    response = send(query="hi")

    assert response.status == "error"
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


def test_catalog_advertises_plain_schemas(harness) -> None:
    catalog = asyncio.run(agent_loop.build_tool_catalog())

    convert = catalog["convert_svg_to_png"]
    properties = convert.parameters["properties"]
    assert set(properties) == {"artifact_id"}
    assert "x_artifact_ref" not in properties["artifact_id"]
    assert "artifact_id of an existing conversation artifact" in properties["artifact_id"]["description"]
    assert convert.parameters["required"] == ["artifact_id"]
    assert "Requires user approval" in catalog["review_document"].description
    assert agent_loop.ASK_USER_TOOL in catalog


WORKFLOW_ID = "thermal.quick_check"


def _workflow(version: str, *, approval: bool = False, required: Sequence[str] = ("material_id",)) -> SimpleNamespace:
    definition = SimpleNamespace(
        id=WORKFLOW_ID,
        version=version,
        name="Quick Thermal Check",
        description="Thermal screening.",
        steps=[SimpleNamespace(id="s1", skill_id="analyze_thermal")],
        metadata=SimpleNamespace(requires_approval=approval, estimated_duration_seconds=60),
        ui=SimpleNamespace(display_name="Quick Thermal Check"),
    )
    return SimpleNamespace(definition=definition, required_input_paths=list(required))


def _screened(**extra: Any) -> Dict[str, Any]:
    return {
        "step_statuses": {"s1": "succeeded"},
        "step_results": {"s1": {"skill_id": "analyze_thermal", "result": {"answer": "Screened."}}},
        "final_output": {"answer": "Screened."},
        "input_required_steps": [],
        "errors": [],
        **extra,
    }


def _install_workflow(
    monkeypatch,
    *,
    versions: Sequence[str] = ("1.0.0",),
    execute: Optional[Callable[..., Any]] = None,
    health_error: Optional[str] = None,
    approval: bool = False,
    extra_fields: Sequence[Dict[str, Any]] = (),
    material: bool = True,
) -> List[Dict[str, Any]]:
    """Install a one-step workflow registry; returns the recorded execute_workflow calls.

    ``extra_fields`` adds required inputs after ``material_id``; ``material=False`` leaves
    ``material_id`` out.
    """
    material_field = {"field": "material_id", "label": "Material", "description": "Material id", "type": "string"}
    form_fields = [*([material_field] if material else []), *extra_fields]
    required = [form_field["field"] for form_field in form_fields]
    workflows = {version: _workflow(version, approval=approval, required=required) for version in versions}
    newest = workflows[versions[-1]]
    registry = SimpleNamespace(
        list_all=lambda: [newest],
        get=lambda workflow_id, version=None: workflows.get(version) if version else newest,
        build_input_form=lambda **kwargs: {"fields": form_fields},
    )
    executed: List[Dict[str, Any]] = []

    async def fake_execute_workflow(
        workflow, input_params, context, invoke_skill, conversation_id, completed_steps=None
    ):
        executed.append(
            {
                "version": workflow.definition.version,
                "inputs": copy.deepcopy(input_params),
                "completed_steps": copy.deepcopy(completed_steps),
            }
        )
        if execute is None:
            return _screened()
        outcome = execute(context)
        return await outcome if inspect.isawaitable(outcome) else outcome

    async def health(workflow):
        return health_error

    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", True)
    monkeypatch.setattr(agent_loop, "get_workflow_registry", lambda: registry)
    monkeypatch.setattr(agent_loop, "execute_workflow", fake_execute_workflow)
    monkeypatch.setattr(agent_loop, "verify_workflow_source_health", health)
    return executed


def test_explicit_workflow_start_collects_inputs_then_runs(harness, monkeypatch) -> None:
    executed = _install_workflow(monkeypatch)
    llm = harness.script([reply("Screening passed.")])

    first = send(workflow_id=WORKFLOW_ID)

    assert first.status == "needs_info"
    assert first.followup_questions[0]["field"] == "material_id"
    assert llm.requests == []

    second = send(followup_answers={"material_id": "SS316"})

    assert second.status == "completed"
    assert executed[0]["inputs"]["material_id"] == "SS316"
    assert "analyze_thermal" in second.tool_results
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


def test_explicit_workflow_start_runs_the_requested_version(harness, monkeypatch) -> None:
    executed = _install_workflow(monkeypatch, versions=("1.0.0", "2.0.0"))
    harness.script([reply("Screening passed.")])

    response = send(workflow_id=WORKFLOW_ID, workflow_version="1.0.0", followup_answers={"material_id": "SS316"})

    assert response.status == "completed"
    assert [run["version"] for run in executed] == ["1.0.0"]


TEMPERATURE_FIELD = {
    "field": "context.temperature_c",
    "label": "Temperature (C)",
    "description": "Operating temperature",
    "type": "number",
}


def test_explicit_workflow_start_asks_only_missing_inputs(harness, monkeypatch) -> None:
    """A start that carries some inputs asks only for the required ones still missing."""
    executed = _install_workflow(monkeypatch, extra_fields=[TEMPERATURE_FIELD])
    llm = harness.script([reply("Screening passed.")])

    first = send(workflow_id=WORKFLOW_ID, followup_answers={"material_id": "SS316"})

    assert first.status == "needs_info"
    assert [question["field"] for question in first.followup_questions] == ["context.temperature_c"]
    assert llm.requests == []
    assert executed == []

    second = send(followup_answers={"context.temperature_c": 500})

    assert second.status == "completed"
    assert [(run["inputs"]["material_id"], run["inputs"]["context"]) for run in executed] == [
        ("SS316", {"temperature_c": 500})
    ]
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


def test_explicit_workflow_start_with_every_input_asks_nothing(harness, monkeypatch) -> None:
    executed = _install_workflow(monkeypatch, extra_fields=[TEMPERATURE_FIELD])
    harness.script([reply("Screening passed.")])

    response = send(workflow_id=WORKFLOW_ID, followup_answers={"material_id": "SS316", "context.temperature_c": 500})

    assert response.status == "completed"
    assert not response.followup_questions
    assert [(run["inputs"]["material_id"], run["inputs"]["context"]) for run in executed] == [
        ("SS316", {"temperature_c": 500})
    ]


def _runs(executed: List[Dict[str, Any]]) -> List[tuple]:
    return [(run["inputs"]["material_id"], run["inputs"]["context"]) for run in executed]


def test_explicit_workflow_start_coerces_values_by_field_type(harness, monkeypatch) -> None:
    executed = _install_workflow(monkeypatch, extra_fields=[TEMPERATURE_FIELD])
    harness.script([reply("Screening passed.")])

    response = send(workflow_id=WORKFLOW_ID, followup_answers={"material_id": "SS316", "context.temperature_c": "300"})

    assert response.status == "completed"
    (run,) = _runs(executed)
    assert run == ("SS316", {"temperature_c": 300.0})
    assert isinstance(run[1]["temperature_c"], float)


def test_explicit_workflow_start_asks_again_for_an_unparseable_value(harness, monkeypatch) -> None:
    executed = _install_workflow(monkeypatch, extra_fields=[TEMPERATURE_FIELD])
    llm = harness.script([])

    response = send(
        workflow_id=WORKFLOW_ID,
        followup_answers={"material_id": "SS316", "context.temperature_c": "ten", "notes": "made-up"},
    )

    assert response.status == "needs_info"
    assert [question["field"] for question in response.followup_questions] == ["context.temperature_c"]
    assert response.followup_questions[0]["description"].startswith("The value you sent isn't a number.")
    assert llm.requests == []
    assert executed == []
    # Only a value that filled an input is the user's answer; a key that names no input is not.
    (paused,) = harness.store[CONV]["pending_calls"]
    assert paused["input_sources"] == {"material_id": "user"}


def test_explicit_workflow_start_fills_a_nested_input_from_its_leaf_key(harness, monkeypatch) -> None:
    executed = _install_workflow(monkeypatch, extra_fields=[TEMPERATURE_FIELD])
    harness.script([reply("Screening passed.")])

    response = send(workflow_id=WORKFLOW_ID, followup_answers={"material_id": "SS316", "temperature_c": 500})

    assert response.status == "completed"
    assert _runs(executed) == [("SS316", {"temperature_c": 500})]


def test_workflow_slash_command_with_args_keeps_the_given_values(harness, monkeypatch) -> None:
    """The model fills the inputs the slash args name; the values sent with the command stay."""
    executed = _install_workflow(monkeypatch, extra_fields=[TEMPERATURE_FIELD])
    # chat_flow resolves the slash command against its own registry import.
    monkeypatch.setattr(chat_flow, "get_workflow_registry", agent_loop.get_workflow_registry)
    llm = harness.script(
        [
            reply(calls=[tool_call("workflow_thermal_quick_check", {"material_id": "SS316"}, "w1")]),
            reply("Screening passed."),
        ]
    )

    response = send(query="/thermal_quick_check SS316", followup_answers={"context.temperature_c": 300})

    assert response.status == "completed"
    assert "workflow_thermal_quick_check" in llm.requests[0]["tools"]
    assert _runs(executed) == [("SS316", {"temperature_c": 300})]
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


def test_composer_workflow_takes_its_inputs_from_the_message(harness, monkeypatch) -> None:
    """A workflow attached in the chat composer: the model fills its inputs from the message."""
    executed = _install_workflow(monkeypatch, extra_fields=[TEMPERATURE_FIELD])
    llm = harness.script(
        [
            reply(
                calls=[
                    tool_call(
                        "workflow_thermal_quick_check", {"material_id": "SS316", "context.temperature_c": 350}, "w1"
                    )
                ]
            ),
            reply("Screening passed."),
        ]
    )

    response = send(query="Screen SS316 at 350 C", workflow_id=WORKFLOW_ID, selection_source="composer")

    assert response.status == "completed"
    assert "workflow_thermal_quick_check" in llm.requests[0]["tools"]
    assert _runs(executed) == [("SS316", {"temperature_c": 350})]
    user = next(m for m in harness.store[CONV]["llm_messages"] if m["role"] == "user")
    assert user["content"].startswith("Screen SS316 at 350 C")
    assert "[Use the workflow_thermal_quick_check tool for this request.]" in user["content"]
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


def test_composer_workflow_asks_for_what_the_message_leaves_out(harness, monkeypatch) -> None:
    executed = _install_workflow(monkeypatch, extra_fields=[TEMPERATURE_FIELD])
    harness.script([reply(calls=[tool_call("workflow_thermal_quick_check", {"material_id": "SS316"}, "w1")])])

    response = send(query="Screen SS316", workflow_id=WORKFLOW_ID, selection_source="composer")

    assert response.status == "needs_info"
    assert [question["field"] for question in response.followup_questions] == ["context.temperature_c"]
    assert executed == []


def test_composer_workflow_with_no_message_asks_for_every_input(harness, monkeypatch) -> None:
    _install_workflow(monkeypatch, extra_fields=[TEMPERATURE_FIELD])
    llm = harness.script([])

    response = send(query="  ", workflow_id=WORKFLOW_ID, selection_source="composer")

    assert response.status == "needs_info"
    assert [question["field"] for question in response.followup_questions] == [
        "material_id",
        "context.temperature_c",
    ]
    assert llm.requests == []


def test_workflow_start_with_text_and_no_selection_source_does_not_ask_the_model(harness, monkeypatch) -> None:
    """The Workflow Console's run: its text names the run, and the inputs come only as values."""
    _install_workflow(monkeypatch)
    llm = harness.script([])

    response = send(query="Run Thermal Quick Check", workflow_id=WORKFLOW_ID)

    assert response.status == "needs_info"
    assert response.followup_questions[0]["field"] == "material_id"
    assert llm.requests == []


def test_workflow_slash_command_values_go_only_to_the_workflow_call(harness, monkeypatch) -> None:
    """A call the model makes before the workflow call keeps its own arguments."""
    executed = _install_workflow(monkeypatch, extra_fields=[TEMPERATURE_FIELD])
    monkeypatch.setattr(chat_flow, "get_workflow_registry", agent_loop.get_workflow_registry)
    harness.results.update(create_svg_artifact=svg_result)
    harness.script(
        [
            reply(
                calls=[
                    tool_call("create_svg_artifact", {"word": "x"}, "s1"),
                    tool_call("workflow_thermal_quick_check", {"material_id": "SS316"}, "w1"),
                ]
            ),
            reply("Screening passed."),
        ]
    )

    response = send(query="/thermal_quick_check SS316", followup_answers={"context.temperature_c": 300})

    assert response.status == "completed"
    ((skill_id, params),) = harness.invocations
    assert (skill_id, {key: value for key, value in params.items() if not key.startswith("_")}) == (
        "create_svg_artifact",
        {"word": "x"},
    )
    assert _runs(executed) == [("SS316", {"temperature_c": 300})]
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


@pytest.mark.parametrize(
    ("temperature", "context"),
    [
        pytest.param("ten", None, id="unparseable-is-asked-again"),
        pytest.param("300", {"temperature_c": 300.0}, id="numeric-string-is-coerced"),
    ],
)
def test_explicit_workflow_start_reads_a_nested_input_value(harness, monkeypatch, temperature, context) -> None:
    executed = _install_workflow(monkeypatch, extra_fields=[TEMPERATURE_FIELD])
    llm = harness.script([] if context is None else [reply("Screening passed.")])

    response = send(
        workflow_id=WORKFLOW_ID, followup_answers={"material_id": "SS316", "context": {"temperature_c": temperature}}
    )

    if context is None:
        assert response.status == "needs_info"
        assert [question["field"] for question in response.followup_questions] == ["context.temperature_c"]
        assert llm.requests == []
        assert executed == []
    else:
        assert response.status == "completed"
        assert _runs(executed) == [("SS316", context)]
        assert isinstance(executed[0]["inputs"]["context"]["temperature_c"], float)


HOURS_FIELD = {"field": "context.operating_hours", "label": "Operating hours", "type": "integer"}


@pytest.mark.parametrize(
    ("field", "value"),
    [
        pytest.param(TEMPERATURE_FIELD, "nan", id="number-nan"),
        pytest.param(TEMPERATURE_FIELD, "Infinity", id="number-infinity"),
        pytest.param(TEMPERATURE_FIELD, True, id="number-json-true"),
        pytest.param(HOURS_FIELD, 8760.5, id="integer-fraction"),
    ],
)
def test_explicit_workflow_start_asks_again_for_a_value_its_type_rejects(harness, monkeypatch, field, value) -> None:
    executed = _install_workflow(monkeypatch, extra_fields=[field])
    llm = harness.script([])

    response = send(workflow_id=WORKFLOW_ID, followup_answers={"material_id": "SS316", field["field"]: value})

    assert response.status == "needs_info"
    assert [question["field"] for question in response.followup_questions] == [field["field"]]
    assert llm.requests == []
    assert executed == []


def test_explicit_workflow_start_keeps_an_integer_value_as_an_int(harness, monkeypatch) -> None:
    executed = _install_workflow(monkeypatch, extra_fields=[HOURS_FIELD])
    harness.script([reply("Screening passed.")])

    response = send(workflow_id=WORKFLOW_ID, followup_answers={"material_id": "SS316", "context.operating_hours": 3})

    assert response.status == "completed"
    assert _runs(executed) == [("SS316", {"operating_hours": 3})]
    assert type(executed[0]["inputs"]["context"]["operating_hours"]) is int


def test_workflow_slash_command_value_wins_over_the_model_and_the_model_sees_it(harness, monkeypatch) -> None:
    executed = _slash_workflow(monkeypatch)
    harness.script(
        [
            reply(
                calls=[
                    tool_call(
                        "workflow_thermal_quick_check", {"material_id": "SS316", "context.temperature_c": 200}, "w1"
                    )
                ]
            ),
            reply("Screening passed."),
        ]
    )

    response = send(query="/thermal_quick_check SS316 at 200 C", followup_answers={"context.temperature_c": 300})

    assert response.status == "completed"
    assert _runs(executed) == [("SS316", {"temperature_c": 300})]
    (call,) = [
        call
        for message in harness.store[CONV]["llm_messages"]
        for call in message.get("tool_calls") or []
        if call["id"] == "w1"
    ]
    # The model's later turns read the value that ran, not its own 200.
    assert json.loads(call["function"]["arguments"]) == {"material_id": "SS316", "context.temperature_c": 300}


def _slash_workflow(monkeypatch) -> List[Dict[str, Any]]:
    """The two-input workflow, reachable as ``/thermal_quick_check``."""
    executed = _install_workflow(monkeypatch, extra_fields=[TEMPERATURE_FIELD])
    # chat_flow resolves the slash command against its own registry import.
    monkeypatch.setattr(chat_flow, "get_workflow_registry", agent_loop.get_workflow_registry)
    return executed


def test_workflow_slash_command_values_last_only_for_their_own_turn(harness, monkeypatch) -> None:
    executed = _slash_workflow(monkeypatch)
    harness.script(
        [
            reply("Which material grade did you mean?"),
            reply(calls=[tool_call("workflow_thermal_quick_check", {"material_id": "SS316"}, "w1")]),
        ]
    )

    first = send(query="/thermal_quick_check SS316", followup_answers={"context.temperature_c": 300})
    assert first.status == "answer"

    second = send(query="Screen SS316 for me.")

    assert second.status == "needs_info"
    assert [question["field"] for question in second.followup_questions] == ["context.temperature_c"]
    assert executed == []


def test_unused_slash_command_values_are_logged_when_dropped(harness, monkeypatch, caplog) -> None:
    _slash_workflow(monkeypatch)
    harness.results.update(analyze_thermal=lambda params: {"result": {"answer": "OK."}})
    harness.script(
        [
            reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316", "temperature_c": 300}, "a1")]),
            reply("Thermal check done."),
            reply("Hello."),
        ]
    )

    send(query="/thermal_quick_check SS316", followup_answers={"context.temperature_c": 300})
    with caplog.at_level(logging.WARNING, logger="orchestrator.agent_loop"):
        send(query="Thanks.")

    (record,) = [r for r in caplog.records if "start inputs" in r.getMessage()]
    assert record.getMessage() == (
        "Dropping the start inputs held for workflow_thermal_quick_check (context.temperature_c): "
        "the model never called it"
    )
    assert "300" not in record.getMessage()


def test_workflow_slash_command_keeps_an_unknown_key_as_an_argument_not_an_answer(harness, monkeypatch) -> None:
    executed = _slash_workflow(monkeypatch)
    harness.script([reply(calls=[tool_call("workflow_thermal_quick_check", {}, "w1")])])

    response = send(
        query="/thermal_quick_check SS316", followup_answers={"context.temperature_c": 300, "notes": "made-up"}
    )

    assert response.status == "needs_info"
    assert [question["field"] for question in response.followup_questions] == ["material_id"]
    assert executed == []
    (paused,) = harness.store[CONV]["pending_calls"]
    assert paused["arguments"]["notes"] == "made-up"
    assert paused["input_sources"] == {"context.temperature_c": "user"}


def test_workflow_slash_command_values_fill_only_the_first_call_of_the_workflow(harness, monkeypatch) -> None:
    executed = _slash_workflow(monkeypatch)
    harness.script(
        [
            reply(
                calls=[
                    tool_call("workflow_thermal_quick_check", {"material_id": "SS316"}, "w1"),
                    tool_call("workflow_thermal_quick_check", {"material_id": "SS347"}, "w2"),
                ]
            )
        ]
    )

    response = send(query="/thermal_quick_check SS316 and SS347", followup_answers={"context.temperature_c": 300})

    # The second call still asks; the first holds the value and waits for it.
    assert response.status == "needs_info"
    assert [question["field"] for question in response.followup_questions] == ["context.temperature_c"]
    assert executed == []
    calls = {call["id"]: call for call in harness.store[CONV]["pending_calls"]}
    assert calls["w1"]["arguments"] == {"material_id": "SS316", "context.temperature_c": 300}
    assert calls["w1"]["input_sources"]["context.temperature_c"] == "user"
    assert calls["w2"]["arguments"] == {"material_id": "SS347"}
    assert calls["w2"]["status"] == "needs_args"


def test_workflow_slash_command_leaf_key_fills_the_full_path(harness, monkeypatch) -> None:
    executed = _slash_workflow(monkeypatch)
    harness.script(
        [
            reply(calls=[tool_call("workflow_thermal_quick_check", {"material_id": "SS316"}, "w1")]),
            reply("Screening passed."),
        ]
    )

    response = send(query="/thermal_quick_check SS316", followup_answers={"temperature_c": 300})

    assert response.status == "completed"
    (run,) = executed
    assert run["inputs"]["context"] == {"temperature_c": 300}
    assert "temperature_c" not in run["inputs"]


def test_explicit_start_of_a_workflow_without_inputs_runs_once(harness, monkeypatch) -> None:
    executed = _install_workflow(monkeypatch, material=False)
    harness.script([reply("Screening passed.")])

    response = send(workflow_id=WORKFLOW_ID)

    assert response.status == "completed"
    assert not response.followup_questions
    assert len(executed) == 1


def _install_workflow_with_optional_input(monkeypatch, tmp_path) -> List[Dict[str, Any]]:
    """A real template loaded by the real registry: two required inputs and one optional,
    each typed as a number in ``ui.input_overrides``; returns the recorded execute_workflow calls."""
    template = {
        "id": WORKFLOW_ID,
        "name": "Quick Thermal Check",
        "version": "1.0.0",
        "description": "Thermal screening.",
        "matching": {"patterns": ["x"]},
        "inputs": {"required": ["material_id", "context.temperature_c"], "optional": ["context.pressure_mpa"]},
        "execution": {"mode": "sequential", "on_error": "fail_fast"},
        "steps": [
            {
                "id": "s1",
                "skill_id": "analyze_thermal",
                "params": {
                    "material_id": {"from": "input.material_id"},
                    "temperature_c": {"from": "input.context.temperature_c"},
                    "pressure_mpa": {"from": "input.context.pressure_mpa", "optional": True},
                },
            }
        ],
        "ui": {
            "input_overrides": {
                "context.temperature_c": {"label": "Temperature", "type": "number"},
                "context.pressure_mpa": {"label": "Pressure", "type": "number", "unit": "MPa"},
            }
        },
    }
    (tmp_path / "quick_thermal_check.yaml").write_text(yaml.safe_dump(template))
    registry = WorkflowRegistry(workflows_dir=str(tmp_path), strict=True)
    assert registry.refresh(list(CAPABILITIES))["errors"] == []
    executed: List[Dict[str, Any]] = []

    async def fake_execute_workflow(
        workflow, input_params, context, invoke_skill, conversation_id, completed_steps=None
    ):
        executed.append({"inputs": copy.deepcopy(input_params)})
        return _screened()

    async def health(workflow):
        return None

    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", True)
    monkeypatch.setattr(agent_loop, "get_workflow_registry", lambda: registry)
    monkeypatch.setattr(agent_loop, "execute_workflow", fake_execute_workflow)
    monkeypatch.setattr(agent_loop, "verify_workflow_source_health", health)
    return executed


@pytest.mark.parametrize(
    ("pressure", "context"),
    [
        pytest.param("15.5", {"temperature_c": 300, "pressure_mpa": 15.5}, id="numeric-string-is-coerced"),
        pytest.param("high", {"temperature_c": 300}, id="unparseable-is-dropped-and-not-asked"),
    ],
)
def test_explicit_workflow_start_coerces_an_optional_input_by_its_declared_type(
    harness, monkeypatch, tmp_path, pressure, context
) -> None:
    executed = _install_workflow_with_optional_input(monkeypatch, tmp_path)
    harness.script([reply("Screening passed.")])

    response = send(
        workflow_id=WORKFLOW_ID,
        followup_answers={"material_id": "SS316", "context.temperature_c": 300, "context.pressure_mpa": pressure},
    )

    assert response.status == "completed"
    assert not response.followup_questions
    assert _runs(executed) == [("SS316", context)]
    # Equality alone would not catch a numeric string; no value may reach the run as text.
    assert all(not isinstance(value, str) for value in executed[0]["inputs"]["context"].values())


SHIPPED_WORKFLOW = Path(__file__).resolve().parents[1] / "workflows" / "comprehensive_material_analysis.yaml"


def test_shipped_workflow_describes_the_inputs_the_start_form_asks_for(tmp_path) -> None:
    """With nothing given, the API describes the inputs a start asks for, in the same order and
    with the same labels."""
    (tmp_path / SHIPPED_WORKFLOW.name).write_text(SHIPPED_WORKFLOW.read_text())
    skill_ids = {step["skill_id"] for step in yaml.safe_load(SHIPPED_WORKFLOW.read_text())["steps"]}
    capabilities = {skill_id: _capability(skill_id, {"type": "object", "properties": {}}) for skill_id in skill_ids}
    registry = WorkflowRegistry(workflows_dir=str(tmp_path), strict=True)
    assert registry.refresh(list(capabilities.values()))["errors"] == []
    (workflow,) = registry.list_all()

    described = describe_inputs(workflow, capabilities)
    asked = registry.build_input_form(
        workflow_id=workflow.definition.id, version=None, capabilities_by_skill=capabilities, include_optional=True
    )["fields"]

    assert [field["id"] for field in described["required"]] == ["material_id", "context.temperature_c"]
    assert [
        (field["id"], field["label"], field["required"]) for field in described["required"] + described["optional"]
    ] == [(field["field"], field["label"], field["required"]) for field in asked]


def test_approval_gate_for_a_workflow_names_the_workflow(harness, monkeypatch) -> None:
    _install_workflow(monkeypatch, versions=("1.0.0", "2.0.0"), approval=True)
    harness.script([])

    response = send(
        workflow_id=WORKFLOW_ID,
        workflow_version="1.0.0",
        selection_source="catalog",
        followup_answers={"material_id": "SS316"},
    )

    assert response.status == "plan_ready"
    assert response.plan["workflow_id"] == WORKFLOW_ID
    assert response.plan["workflow_version"] == "1.0.0"
    assert response.plan["selection_source"] == "catalog"


def test_unhealthy_workflow_source_fails_the_call_without_running(harness, monkeypatch) -> None:
    executed = _install_workflow(monkeypatch, health_error="Workflow source repo is unreachable.")

    def sees_error(request):
        content = json.loads(request["messages"][-1]["content"])
        assert content == {"status": "failed", "error": "Workflow source repo is unreachable."}
        return reply("The workflow source is down right now.")

    harness.script([sees_error])

    response = send(workflow_id=WORKFLOW_ID, followup_answers={"material_id": "SS316"})

    assert response.status == "answer"
    assert executed == []


def test_workflow_input_required_resumes_each_blocked_step(harness, monkeypatch) -> None:
    runs = iter(
        [
            _screened(
                step_statuses={"s1": "input_required", "s2": "input_required"},
                step_results={},
                input_required_steps=[
                    {
                        "step_id": "s1",
                        "skill_id": "analyze_thermal",
                        "input_required": {"missing_inputs": [{"name": "units", "type": "string"}], "hint": "Units?"},
                        "_a2a_task_id": "task-thermal",
                        "_a2a_context_id": "ctx-thermal",
                    },
                    {
                        "step_id": "s2",
                        "skill_id": "create_svg_artifact",
                        "input_required": {"missing_inputs": [{"name": "color", "type": "string"}]},
                        "_a2a_task_id": "task-svg",
                    },
                ],
            ),
            _screened(),
        ]
    )
    executed = _install_workflow(monkeypatch, execute=lambda context: next(runs))
    svg_replies = iter(
        [
            {
                "input_required": {"missing_inputs": [{"name": "word", "type": "string"}]},
                "_a2a_task_id": "task-svg-2",
            },
            svg_result({"word": "x"}),
        ]
    )
    harness.results.update(
        analyze_thermal=lambda params: {"result": {"answer": "SI it is."}},
        create_svg_artifact=lambda params: next(svg_replies),
    )
    harness.script([reply("Screening passed.")])

    first = send(workflow_id=WORKFLOW_ID, followup_answers={"material_id": "SS316"})
    assert first.status == "needs_info"
    assert first.message == "Units?"
    assert sorted(q["field"] for q in first.followup_questions) == ["color", "units"]

    second = send(followup_answers={"units": "SI", "color": "red"})
    # Each blocked task gets only its own inputs, on its own A2A task.
    resumed = {skill: params for skill, params in harness.invocations}
    assert resumed["analyze_thermal"]["_a2a_task_id"] == "task-thermal"
    assert resumed["analyze_thermal"]["_a2a_context_id"] == "ctx-thermal"
    # Answers are merged into each step's params, but never a sibling's answer.
    assert resumed["analyze_thermal"]["units"] == "SI" and "color" not in resumed["analyze_thermal"]
    assert resumed["create_svg_artifact"]["color"] == "red" and "units" not in resumed["create_svg_artifact"]
    assert resumed["analyze_thermal"]["_input_sources"]["units"] == "user"
    assert "color" not in resumed["analyze_thermal"]["_input_sources"]
    assert resumed["create_svg_artifact"]["_a2a_task_id"] == "task-svg"
    # The SVG step is still blocked, so the template does not continue yet.
    assert second.status == "needs_info"
    assert [q["field"] for q in second.followup_questions] == ["word"]
    assert len(executed) == 1

    third = send(followup_answers={"word": "x"})

    last_skill, last_params = harness.invocations[-1]
    assert (last_skill, last_params["word"]) == ("create_svg_artifact", "x")
    assert last_params["_a2a_task_id"] == "task-svg-2"
    assert third.status == "completed"
    # The template continues past both finished steps instead of running them again.
    assert len(executed) == 2
    assert {step: done["status"] for step, done in executed[1]["completed_steps"].items()} == {
        "s1": "succeeded",
        "s2": "succeeded",
    }
    assert {"material_id": "SS316", "units": "SI", "color": "red", "word": "x"}.items() <= executed[1]["inputs"].items()
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


def _install_compiled_workflow(monkeypatch, steps: List[Dict[str, Any]]) -> None:
    """A real compiled template, run by the real executor."""
    from pathlib import Path

    from workflow_library.compiler import compile_workflow

    raw = {
        "id": WORKFLOW_ID,
        "name": "Quick Thermal Check",
        "version": "1.0.0",
        "description": "Thermal screening.",
        "matching": {"patterns": ["x"]},
        "inputs": {"required": ["material_id", "word"]},
        "execution": {"mode": "sequential", "on_error": "fail_fast"},
        "steps": steps,
    }
    workflow = compile_workflow(
        raw=raw, source_path=Path("test.yaml"), capabilities_by_skill={c.skill_id: c for c in CAPABILITIES}
    )
    fields = [{"field": name, "label": name, "type": "string"} for name in ("material_id", "word")]
    registry = SimpleNamespace(
        list_all=lambda: [workflow],
        get=lambda workflow_id, version=None: workflow,
        build_input_form=lambda **kwargs: {"fields": fields},
    )

    async def health(workflow):
        return None

    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", True)
    monkeypatch.setattr(agent_loop, "get_workflow_registry", lambda: registry)
    monkeypatch.setattr(agent_loop, "verify_workflow_source_health", health)


SVG_THEN_THERMAL = [
    {"id": "svg", "skill_id": "create_svg_artifact", "params": {"word": {"from": "input.word"}}},
    {
        "id": "thermal",
        "skill_id": "analyze_thermal",
        "depends_on": ["svg"],
        "params": {"material_id": {"from": "input.material_id"}, "temperature_c": {"literal": 300}},
    },
]


def _thermal_asks(missing: Dict[str, Any], then: Dict[str, Any]) -> Callable[[Dict[str, Any]], Dict[str, Any]]:
    replies = iter([{"input_required": {"missing_inputs": [missing]}, "_a2a_task_id": "task-thermal"}, then])
    return lambda params: next(replies)


def test_resumed_workflow_continues_without_rerunning_finished_steps(harness, monkeypatch) -> None:
    _install_compiled_workflow(monkeypatch, SVG_THEN_THERMAL)
    harness.results.update(
        create_svg_artifact=svg_result,
        analyze_thermal=_thermal_asks({"name": "units", "type": "string"}, {"result": {"answer": "SI it is."}}),
    )
    harness.script([reply("Screened.")])

    first = send(workflow_id=WORKFLOW_ID, followup_answers={"material_id": "SS316", "word": "x"})
    assert first.status == "needs_info"
    assert [q["field"] for q in first.followup_questions] == ["units"]

    second = send(followup_answers={"units": "SI"})

    assert second.status == "completed"
    # The SVG step ran once; the thermal step was resumed on its own task, not restarted.
    assert [skill for skill, _ in harness.invocations] == ["create_svg_artifact", "analyze_thermal", "analyze_thermal"]
    resumed = harness.invocations[-1][1]
    assert (resumed["_a2a_task_id"], resumed["units"]) == ("task-thermal", "SI")
    # The workflow-start form answers are the user's, not the model's.
    assert resumed["_input_sources"] == {"material_id": "user", "word": "user", "units": "user"}
    assert [a["artifact_id"] for a in harness.store[CONV]["context"]["artifacts"]] == ["svg-1"]
    # Each step records the inputs it was actually given.
    report = harness.store[CONV]["conversation_history"][-1]
    assert report["tool_inputs"] == {
        "create_svg_artifact": {"word": "x"},
        "analyze_thermal": {"material_id": "SS316", "temperature_c": 300, "units": "SI"},
    }
    assert report["tool_results"]["analyze_thermal"] == {"answer": "SI it is."}
    assert_transcript_valid(harness.store[CONV]["llm_messages"])


def test_an_error_from_a_resumed_workflow_step_fails_it_and_blocks_its_dependents(harness, monkeypatch) -> None:
    steps = {step["id"]: step for step in SVG_THEN_THERMAL}
    _install_compiled_workflow(
        monkeypatch,
        [{**steps["thermal"], "depends_on": []}, {**steps["svg"], "depends_on": ["thermal"]}],
    )
    harness.results.update(
        create_svg_artifact=svg_result,
        analyze_thermal=_thermal_asks({"name": "units", "type": "string"}, {"error": "Unsupported units."}),
    )
    llm = harness.script([reply("The screening failed.")])

    assert send(workflow_id=WORKFLOW_ID, followup_answers={"material_id": "SS316", "word": "x"}).status == "needs_info"
    response = send(followup_answers={"units": "furlongs"})

    assert response.status == "answer"
    assert [skill for skill, _ in harness.invocations] == ["analyze_thermal", "analyze_thermal"]
    result = json.loads(llm.requests[0]["messages"][-1]["content"])
    assert result["status"] == "failed"
    assert result["step_statuses"] == {"thermal": "failed", "svg": "blocked"}
    assert result["errors"] == [{"step_id": "thermal", "skill_id": "analyze_thermal", "error": "Unsupported units."}]


def test_workflow_keeps_artifacts_a_sibling_call_produced_meanwhile(harness, monkeypatch) -> None:
    async def slow_screen(context):
        for _ in range(5):  # let the sibling SVG call finish while this "runs"
            await asyncio.sleep(0)
        return _screened()

    _install_workflow(monkeypatch, execute=slow_screen)
    harness.results.update(create_svg_artifact=svg_result, convert_svg_to_png=png_result)
    workflow_tool = agent_loop.workflow_tool_for(asyncio.run(agent_loop.build_tool_catalog()), WORKFLOW_ID)
    harness.script(
        [
            reply(
                calls=[
                    tool_call(workflow_tool.name, {"material_id": "SS316"}, "w1"),
                    tool_call("create_svg_artifact", {"word": "x"}, "c1"),
                ]
            ),
            reply(calls=[tool_call("convert_svg_to_png", {"artifact_id": "svg-1"}, "c2")]),
            reply("Screened and converted."),
        ]
    )

    response = send(query="Screen SS316 and make an SVG, then convert it")

    assert response.status == "completed"
    assert [skill for skill, _ in harness.invocations] == ["create_svg_artifact", "convert_svg_to_png"]
    artifacts = [a["artifact_id"] for a in harness.store[CONV]["context"]["artifacts"]]
    assert artifacts == ["svg-1", "png-1"]


# --------------------------------------------------------------------------- #
# Concurrent turns: transcript repair and restore fidelity
# --------------------------------------------------------------------------- #


def test_llm_view_repairs_a_transcript_interleaved_by_another_turn() -> None:
    call = tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")
    other = tool_call("create_svg_artifact", {"word": "x"}, "c9")
    messages = [
        {"role": "user", "content": "analyze", "turn_id": "A", "turn_started_at": 1.0, "msg_id": "m_a1"},
        {
            "role": "assistant",
            "content": None,
            "tool_calls": [call],
            "turn_id": "A",
            "turn_started_at": 1.0,
            "msg_id": "m_a2",
        },
        # Turn B ran in between, and its own pending call was superseded.
        {"role": "user", "content": "other", "turn_id": "B", "turn_started_at": 2.0, "msg_id": "m_b1"},
        {
            "role": "assistant",
            "content": None,
            "tool_calls": [other],
            "turn_id": "B",
            "turn_started_at": 2.0,
            "msg_id": "m_b2",
        },
        # A resumed in turn C: its result now sits after B's block.
        {"role": "tool", "tool_call_id": "c1", "content": '{"status": "succeeded"}', "turn_id": "C", "msg_id": "m_c1"},
        {"role": "tool", "tool_call_id": "orphan", "content": "{}", "turn_id": "C", "msg_id": "m_c2"},
    ]

    view, sources = agent_loop.llm_view(messages)

    assert [(m["role"], m.get("tool_call_id")) for m in view] == [
        ("user", None),
        ("assistant", None),
        ("tool", "c1"),
        ("user", None),
        ("assistant", None),
        ("tool", "c9"),
    ]
    assert json.loads(view[5]["content"])["status"] == "not_executed"
    assert all("turn_id" not in m and "turn_started_at" not in m and "msg_id" not in m for m in view)
    # One source per view message. A moved result keeps its own; the made-up result
    # of the superseded call takes its assistant message's, so the pair stays together.
    assert sources == [
        ("m_a1", "A"),
        ("m_a2", "A"),
        ("m_c1", "C"),
        ("m_b1", "B"),
        ("m_b2", "B"),
        ("m_b2", "B"),
    ]
    assert_transcript_valid(view)
    assert agent_loop.llm_view([{"role": "user", "content": "old", "turn_id": "legacy"}])[1] == [(None, "legacy")]


def _record(**fields: Any) -> Dict[str, Any]:
    return {"generation": 1, "based_on": 0, "summary": "## Goal\nAnalyse SS316.", "covered_ids": [], **fields}


def test_llm_view_places_the_summary_and_leaves_out_what_it_covers() -> None:
    call = tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")
    messages = [
        {"role": "user", "content": "analyze", "turn_id": "A", "msg_id": "m1"},
        {"role": "assistant", "content": None, "tool_calls": [call], "turn_id": "A", "msg_id": "m2"},
        {"role": "tool", "tool_call_id": "c1", "content": "{}", "turn_id": "A", "msg_id": "m3"},
        {"role": "assistant", "content": "OK at 550 C.", "turn_id": "A", "msg_id": "m4"},
        {"role": "user", "content": "and at 600?", "turn_id": "B", "msg_id": "m5"},
    ]
    record = _record(
        covered_ids=["m1", "m2", "m3", "m4"],
        anchors={"artifact_ids": ["svg-1"], "uris": [], "tools": ["analyze_thermal"]},
    )

    view, sources = agent_loop.llm_view(messages, record)

    assert [m["role"] for m in view] == ["user", "user"]
    assert view[0]["content"].startswith("[CONTEXT SUMMARY") and "## Goal\nAnalyse SS316." in view[0]["content"]
    assert "- Artifact ids: svg-1\n- Tools called: analyze_thermal" in view[0]["content"]
    assert view[1] == {"role": "user", "content": "and at 600?"}
    # The summary has no stored message behind it.
    assert sources == [(None, None), ("m5", "B")]
    assert_transcript_valid(view)


def test_llm_view_drops_the_result_of_a_covered_call() -> None:
    """A running turn's copy can hold a result whose call another turn's compaction
    covered. The result has no call left to follow, so it goes too."""
    call = tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")
    messages = [
        {"role": "user", "content": "analyze", "turn_id": "A", "msg_id": "m1"},
        {"role": "assistant", "content": None, "tool_calls": [call], "turn_id": "A", "msg_id": "m2"},
        {"role": "tool", "tool_call_id": "c1", "content": "{}", "turn_id": "C", "msg_id": "m3"},
        {"role": "user", "content": "next", "turn_id": "C", "msg_id": "m4"},
    ]

    view, sources = agent_loop.llm_view(messages, _record(covered_ids=["m1", "m2"]))

    assert [m["role"] for m in view] == ["user", "user"]
    assert sources == [(None, None), ("m4", "C")]
    assert_transcript_valid(view)


def test_llm_view_with_a_stubs_only_record_adds_no_summary() -> None:
    messages = [{"role": "user", "content": "hello", "turn_id": "A", "msg_id": "m1"}]

    view, sources = agent_loop.llm_view(messages, _record(summary=None))

    assert view == [{"role": "user", "content": "hello"}] and sources == [("m1", "A")]


def test_the_loop_sends_the_stored_summary_and_keeps_the_record(harness) -> None:
    llm = harness.script([reply("First answer."), reply("Second answer.")])
    send(query="First question")
    stored = harness.store[CONV]
    assert stored["compaction"] is None
    # What a committed compaction leaves behind: the record, and the covered turn gone.
    stored["compaction"] = _record(covered_ids=["m_gone"])
    stored["llm_messages"] = []

    assert send(query="Second question").message == "Second answer."

    sent = llm.requests[-1]["messages"]
    assert [m["role"] for m in sent] == ["system", "user", "user"]
    assert sent[1]["content"].startswith("[CONTEXT SUMMARY") and "Analyse SS316." in sent[1]["content"]
    assert sent[2]["content"].startswith("Second question")
    assert_transcript_valid(sent[1:])
    # The turn's own store carries the record on, and the summary is never stored as a message.
    assert harness.store[CONV]["compaction"] == _record(covered_ids=["m_gone"])
    assert [m["role"] for m in harness.store[CONV]["llm_messages"]] == ["user", "assistant"]


def test_pause_entries_carry_the_reply_text_and_approval_adds_no_bubble(harness) -> None:
    harness.results.update(review_document=lambda params: {"result": {"answer": "Reviewed."}})
    harness.script(
        [reply("Shall I review it?", [tool_call("review_document", {"title": "SAR"}, "c1")]), reply("Done.")]
    )

    send(query="Review the SAR")
    plan_entry = harness.store[CONV]["conversation_history"][-1]
    assert plan_entry["type"] == "plan" and plan_entry["content"] == "Shall I review it?"

    send(plan_approved=True)
    approval = next(e for e in harness.store[CONV]["conversation_history"] if e.get("type") == "plan_approved")
    assert "content" not in approval


# --------------------------------------------------------------------------- #
# Turn-start store: Chat History lists a new chat while its first turn runs
# --------------------------------------------------------------------------- #


def test_new_turn_stored_before_planning(harness, monkeypatch) -> None:
    """When a new user turn starts, chat() stores the conversation with the user's entry
    before it generates the title or runs the orchestration loop."""
    seen_at_title: list[dict[str, Any] | None] = []

    async def small(self, *args: Any, **kwargs: Any) -> SimpleNamespace:
        # Title errors are swallowed, so record here and assert after the turn.
        seen_at_title.append(copy.deepcopy(harness.store.get(CONV)))
        return SimpleNamespace(text="Test title")

    monkeypatch.setattr(_ScriptedClient, "small", small)
    harness.script([reply("Hello! How can I help?")])

    response = send(query="Start a new chat")

    assert response.status == "answer"
    assert len(seen_at_title) == 1
    early = seen_at_title[0]
    assert early is not None, "the conversation was not stored before the title call"
    assert early["user_query"] == "Start a new chat"
    assert [(e["role"], e.get("content")) for e in early["conversation_history"]] == [("user", "Start a new chat")]

    final = harness.store[CONV]
    assert [(e["role"], e.get("content")) for e in final["conversation_history"]] == [
        ("user", "Start a new chat"),
        ("assistant", "Hello! How can I help?"),
    ]
    assert final["title"] == "Test title"


def test_early_store_failure_keeps_the_turn(harness, monkeypatch, caplog) -> None:
    """When the turn-start store raises, chat() logs a warning and still completes the
    turn and stores its result: the turn-start store is best-effort."""
    import redis

    save = chat_flow.store_conversation  # the harness's in-memory store
    calls: list[str] = []

    def flaky_save(conv_id: str, state: dict[str, Any]) -> None:
        calls.append(conv_id)
        if len(calls) == 1:
            raise redis.ConnectionError("Valkey is down")
        save(conv_id, state)

    monkeypatch.setattr(chat_flow, "store_conversation", flaky_save)
    harness.script([reply("Hello! How can I help?")])

    with caplog.at_level(logging.WARNING, logger="orchestrator.chat_flow"):
        response = send(query="Start a new chat")

    assert response.status == "answer"
    assert [(e["role"], e.get("content")) for e in harness.store[CONV]["conversation_history"]] == [
        ("user", "Start a new chat"),
        ("assistant", "Hello! How can I help?"),
    ]
    warnings = [r for r in caplog.records if r.name == "orchestrator.chat_flow" and r.levelno == logging.WARNING]
    assert any(CONV in r.getMessage() for r in warnings), "no warning names the conversation id"


# --------------------------------------------------------------------------- #
# Task plan (ORCHESTRATOR_TASK_PLAN)
# --------------------------------------------------------------------------- #

PLAN = {
    "goal": "A PNG with the word",
    "tasks": [{"id": "1", "title": "Create the SVG"}, {"id": "2", "title": "Convert it to PNG", "depends_on": ["1"]}],
}


@pytest.fixture
def planning(harness, monkeypatch):
    monkeypatch.setattr(runtime, "ENABLE_TASK_PLAN", True)
    harness.results.update(create_svg_artifact=svg_result, convert_svg_to_png=png_result)
    return harness


def system_prompt(request: Dict[str, Any]) -> str:
    return request["messages"][0]["content"]


def last_result(request: Dict[str, Any]) -> Dict[str, Any]:
    return json.loads(request["messages"][-1]["content"])


@pytest.mark.parametrize(
    ("value", "enabled"),
    [
        (None, False),
        ("", False),
        ("false", False),
        ("0", False),
        ("1", True),
        ("true", True),
        ("TRUE", True),
        ("yes", True),
    ],
)
def test_task_plan_is_off_unless_the_flag_says_on(monkeypatch, value: Optional[str], enabled: bool) -> None:
    if value is None:
        monkeypatch.delenv("ORCHESTRATOR_TASK_PLAN", raising=False)
    else:
        monkeypatch.setenv("ORCHESTRATOR_TASK_PLAN", value)

    assert runtime.task_plan_enabled() is enabled


def test_task_plan_off_leaves_the_tools_and_prompt_alone(harness, monkeypatch) -> None:
    # Set here, so an ORCHESTRATOR_TASK_PLAN in the shell running the suite doesn't matter
    monkeypatch.setattr(runtime, "ENABLE_TASK_PLAN", False)
    llm = harness.script([reply("Hello!")])

    send(query="Hi")

    assert agent_loop.PROPOSE_PLAN_TOOL not in llm.requests[0]["tools"]
    assert "TASK PLAN" not in system_prompt(llm.requests[0])


def test_with_the_task_plan_off_a_plan_call_is_an_unknown_tool(harness, monkeypatch) -> None:
    monkeypatch.setattr(runtime, "ENABLE_TASK_PLAN", False)

    def sees_unknown_tool(request):
        assert last_result(request) == {"status": "failed", "error": "Unknown tool 'propose_plan'."}
        return reply("Hello!")

    harness.script([reply(calls=[tool_call("propose_plan", PLAN, "c1")]), sees_unknown_tool])

    assert send(query="Make a PNG").status == "answer"
    assert harness.invocations == []


def test_turning_the_task_plan_off_drops_the_stored_plan(planning, monkeypatch) -> None:
    approved_plan(planning, reply("Planned."))
    assert planning.store[CONV]["task_plan"]["version"] == 1

    monkeypatch.setattr(runtime, "ENABLE_TASK_PLAN", False)
    planning.script([reply("Hello!")])
    send(query="Hi")

    assert planning.store[CONV]["task_plan"] is None


def test_proposed_plan_waits_for_approval_then_steers_every_step(planning) -> None:
    def sees_approved_plan(request):
        assert last_result(request)["status"] == "approved"
        assert "1. [pending] Create the SVG\n2. [pending] Convert it to PNG (after 1)" in system_prompt(request)
        return reply(calls=[tool_call("create_svg_artifact", {"word": "Popelnase"}, "c2")])

    def still_sees_plan(request):
        assert "Goal: A PNG with the word" in system_prompt(request)
        return reply(calls=[tool_call("convert_svg_to_png", {"artifact_id": "svg-1"}, "c3")])

    llm = planning.script(
        [
            reply("Here is my plan.", calls=[tool_call("propose_plan", PLAN, "c1")]),
            sees_approved_plan,
            still_sees_plan,
            reply("Here is the PNG."),
        ]
    )

    first = send(query="Create a PNG image with the word Popelnase")

    assert agent_loop.PROPOSE_PLAN_TOOL in llm.requests[0]["tools"]
    assert first.status == "plan_ready"
    assert first.message == "Here is my plan."
    assert first.plan["kind"] == "task_plan"
    assert first.plan["intent"] == "A PNG with the word"
    assert first.plan["steps"] == ["Create the SVG", "Convert it to PNG (after 1)"]
    assert planning.invocations == []
    assert planning.store[CONV]["task_plan"] is None

    second = send(plan_approved=True)

    assert second.status == "completed"
    assert [skill for skill, _ in planning.invocations] == ["create_svg_artifact", "convert_svg_to_png"]
    plan = planning.store[CONV]["task_plan"]
    assert plan["version"] == 1
    assert [task["title"] for task in plan["tasks"]] == ["Create the SVG", "Convert it to PNG"]
    assert_transcript_valid(planning.store[CONV]["llm_messages"])


def test_rejected_proposal_keeps_the_approved_plan(planning) -> None:
    def sees_open_plan(request):
        assert "1. [pending] Create the SVG" in system_prompt(request)
        return reply(calls=[tool_call("propose_plan", {"goal": "Other", "tasks": [{"id": "1", "title": "x"}]}, "c2")])

    planning.script([reply(calls=[tool_call("propose_plan", PLAN, "c1")]), reply("Plan approved."), sees_open_plan])

    send(query="Create a PNG image with the word Popelnase")
    send(plan_approved=True)
    send(query="Do something else instead")
    response = send(plan_rejected=True)

    assert response.status == "answer"
    assert planning.store[CONV]["task_plan"]["goal"] == "A PNG with the word"
    assert planning.store[CONV]["task_plan"]["version"] == 1
    assert planning.invocations == []


def test_reply_to_a_proposal_gets_a_revised_one(planning) -> None:
    def revises(request):
        result = last_result(request)
        assert result["status"] == "not_executed"
        assert "only the SVG" in result["message"]
        return reply(calls=[tool_call("propose_plan", {"goal": "An SVG", "tasks": [PLAN["tasks"][0]]}, "c2")])

    planning.script([reply(calls=[tool_call("propose_plan", PLAN, "c1")]), revises])

    send(query="Create a PNG image with the word Popelnase")
    response = send(query="only the SVG please")

    assert response.status == "plan_ready"
    assert response.plan["steps"] == ["Create the SVG"]
    assert planning.invocations == []


def test_plan_proposal_runs_alone(planning) -> None:
    def sees_held_calls(request):
        results = [json.loads(m["content"]) for m in request["messages"] if m["role"] == "tool"]
        assert [r["status"] for r in results] == ["approved", "not_executed", "not_executed"]
        assert results[1]["message"] == "Wait for the plan to be approved before running steps."
        return reply("Starting now.")

    planning.script(
        [
            reply(
                calls=[
                    tool_call("propose_plan", PLAN, "c1"),
                    tool_call("create_svg_artifact", {"word": "Popelnase"}, "c2"),
                    tool_call("propose_plan", PLAN, "c3"),
                ]
            ),
            sees_held_calls,
        ]
    )

    first = send(query="Create a PNG image with the word Popelnase")
    assert first.status == "plan_ready"
    assert first.message == "Proposed plan: A PNG with the word"
    assert first.plan["steps"] == ["Create the SVG", "Convert it to PNG (after 1)"]

    second = send(plan_approved=True)

    assert second.status == "answer"
    assert planning.invocations == []
    assert_transcript_valid(planning.store[CONV]["llm_messages"])


def test_malformed_proposal_is_an_error_for_the_model(planning) -> None:
    def sees_error(request):
        assert last_result(request) == {"status": "failed", "error": "tasks must be a non-empty list."}
        return reply("I could not draft a plan.")

    planning.script([reply(calls=[tool_call("propose_plan", {"goal": "g", "tasks": []}, "c1")]), sees_error])

    assert send(query="Do two things").status == "answer"


def test_finished_plan_is_dropped_when_the_next_request_starts(planning) -> None:
    done = agent_loop.task_plan.approve(agent_loop.task_plan.propose("g", [{"id": "1", "title": "a"}]), None)
    done["tasks"][0]["status"] = "completed"
    planning.store[CONV] = {"task_plan": done}

    def sees_no_plan(request):
        assert "CURRENT PLAN\n(no approved plan)" in system_prompt(request)
        return reply("Hello!")

    planning.script([sees_no_plan])

    send(query="Hi")

    assert planning.store[CONV]["task_plan"] is None


def approved_plan(planning, *steps: Any) -> None:
    """Propose PLAN, approve it, then continue with *steps* in the same request."""
    planning.script([reply(calls=[tool_call("propose_plan", PLAN, "p1")]), *steps])
    send(query="Create a PNG image with the word Popelnase")
    planning.response = send(plan_approved=True)


def progress(statuses: Sequence[str], **extra: Any) -> Dict[str, Any]:
    tasks = [{"id": str(i), "status": status} for i, status in enumerate(statuses, start=1)]
    return {"tasks": tasks, **extra}


def test_progress_updates_ride_with_skill_calls_and_never_pause(planning, monkeypatch) -> None:
    lines: List[str] = []
    monkeypatch.setattr(runtime, "store_status_update", lambda conv_id, text, **kwargs: lines.append(text))

    def sees_progress(request):
        assert last_result(request)["status"] == "succeeded"  # the PNG conversion
        assert "1. [completed] Create the SVG" in system_prompt(request)
        return reply("Here is the PNG.", calls=[tool_call("update_plan", progress(["completed", "completed"]), "u3")])

    approved_plan(
        planning,
        reply(
            calls=[
                tool_call("update_plan", progress(["in_progress", "pending"]), "u1"),
                tool_call("create_svg_artifact", {"word": "Popelnase"}, "c1"),
            ]
        ),
        reply(
            calls=[
                tool_call("update_plan", progress(["completed", "in_progress"]), "u2"),
                tool_call("convert_svg_to_png", {"artifact_id": "svg-1"}, "c2"),
            ]
        ),
        sees_progress,
        reply("Here is the PNG."),
    )

    assert planning.response.status == "completed"
    assert [skill for skill, _ in planning.invocations] == ["create_svg_artifact", "convert_svg_to_png"]
    plan = planning.store[CONV]["task_plan"]
    assert plan["version"] == 1
    assert [task["status"] for task in plan["tasks"]] == ["completed", "completed"]
    assert "Plan: 1 of 2 tasks done." in lines and "Plan: 2 of 2 tasks done." in lines
    # The plan tools are the orchestrator's own: only skill calls are announced as next steps
    assert [line for line in lines if line.startswith("Next step:")] == [
        "Next step: 'create_svg_artifact'.",
        "Next step: 'convert_svg_to_png'.",
    ]


def test_progress_waits_for_its_batch_and_a_rejected_batch_drops_it(planning) -> None:
    planning.results.update(review_document=lambda params: {"result": {"answer": "Reviewed."}})
    approved_plan(
        planning,
        reply(
            calls=[
                tool_call("update_plan", progress(["completed", "in_progress"]), "u1"),
                tool_call("review_document", {"title": "PNG"}, "r1"),
            ]
        ),
    )

    # The skill's own card shows only the skill; the progress has not applied yet
    assert [step["name"] for step in planning.response.plan["steps"]] == ["Review Document"]
    assert [task["status"] for task in planning.store[CONV]["task_plan"]["tasks"]] == ["pending", "pending"]

    send(plan_rejected=True)

    assert [task["status"] for task in planning.store[CONV]["task_plan"]["tasks"]] == ["pending", "pending"]
    assert planning.invocations == []


def test_only_the_first_plan_update_in_a_message_counts(planning) -> None:
    first = {"tasks": [{"id": "1"}, {"id": "2"}, {"id": "3", "title": "Render a JPEG"}], "reason": "Add a JPEG."}
    second = {"tasks": [{"id": "1"}], "reason": "Drop the PNG."}

    def sees_second_held(request):
        results = [json.loads(m["content"]) for m in request["messages"] if m["role"] == "tool"]
        assert results[-2]["status"] == "approved"
        assert results[-1] == {
            "status": "not_executed",
            "message": "Send one update_plan per message, with the whole list.",
        }
        return reply("Done.")

    approved_plan(
        planning, reply(calls=[tool_call("update_plan", first, "u1"), tool_call("update_plan", second, "u2")])
    )

    assert planning.response.plan["intent"] == "Add a JPEG."
    planning.script([sees_second_held])
    send(plan_approved=True)

    assert [task["title"] for task in planning.store[CONV]["task_plan"]["tasks"]] == [
        "Create the SVG",
        "Convert it to PNG",
        "Render a JPEG",
    ]


def test_a_change_of_plan_waits_for_approval_with_its_first_call(planning) -> None:
    revision = {
        "tasks": [
            {"id": "1", "status": "completed"},
            {"id": "2", "status": "skipped"},
            {"id": "3", "title": "Render a JPEG", "status": "in_progress", "depends_on": ["1"]},
        ],
        "reason": "PNG conversion is unavailable.",
    }
    approved_plan(
        planning,
        reply(
            "The PNG converter is down; I'd render a JPEG.",
            calls=[
                tool_call("update_plan", revision, "u1"),
                tool_call("create_svg_artifact", {"word": "JPEG"}, "c1"),
            ],
        ),
    )

    assert planning.response.status == "plan_ready"
    assert planning.response.message == "The PNG converter is down; I'd render a JPEG."
    assert planning.response.plan["intent"] == "PNG conversion is unavailable."
    assert planning.response.plan["steps"] == [
        "Create the SVG (completed)",
        "Convert it to PNG (after 1; skipped)",
        "Render a JPEG (after 1; new)",
    ]
    assert planning.response.plan["task_plan"]["changes"]["added"] == ["3"]
    assert planning.invocations == []
    assert planning.store[CONV]["task_plan"]["version"] == 1

    planning.script([reply("Rendered the JPEG.")])
    response = send(plan_approved=True)

    assert response.status == "completed"
    assert [skill for skill, _ in planning.invocations] == ["create_svg_artifact"]
    plan = planning.store[CONV]["task_plan"]
    assert plan["version"] == 2
    assert [task["status"] for task in plan["tasks"]] == ["completed", "skipped", "in_progress"]


def test_a_reply_to_a_change_of_plan_keeps_the_approved_plan(planning) -> None:
    revision = {"tasks": [{"id": "1"}, {"id": "2", "status": "skipped"}], "reason": "Skip the PNG."}

    def follows_the_reply(request):
        result = last_result(request)
        assert result["status"] == "not_executed" and "keep the PNG" in result["message"]
        assert "2. [pending] Convert it to PNG" in system_prompt(request)
        return reply("Keeping the PNG.")

    approved_plan(planning, reply(calls=[tool_call("update_plan", revision, "u1")]))
    assert planning.response.status == "plan_ready"

    planning.script([follows_the_reply])
    send(query="No, keep the PNG")

    plan = planning.store[CONV]["task_plan"]
    assert plan["version"] == 1 and plan["tasks"][1]["status"] == "pending"
    assert planning.invocations == []


def test_a_rejected_change_keeps_the_approved_plan(planning) -> None:
    approved_plan(
        planning,
        reply(calls=[tool_call("update_plan", {"tasks": [{"id": "1", "status": "pending"}]}, "u1")]),
    )
    assert planning.response.message == "Please review the change of plan:"
    assert planning.response.plan["steps"] == ["Create the SVG", "Convert it to PNG (removed)"]

    response = send(plan_rejected=True)

    assert response.status == "answer"
    plan = planning.store[CONV]["task_plan"]
    assert plan["version"] == 1 and len(plan["tasks"]) == 2


@pytest.mark.parametrize(
    ("arguments", "error"),
    [
        ({"tasks": [{"id": "1", "status": "done"}]}, "unknown status 'done'"),
        ({"tasks": "all done"}, "tasks must be a non-empty list."),
    ],
)
def test_malformed_update_is_an_error_for_the_model(planning, arguments, error) -> None:
    def sees_error(request):
        assert error in last_result(request)["error"]
        return reply("Done.")

    approved_plan(planning, reply(calls=[tool_call("update_plan", arguments, "u1")]), sees_error)

    assert planning.response.status == "answer"


def test_update_without_an_approved_plan_is_an_error(planning) -> None:
    def sees_error(request):
        assert last_result(request)["error"] == "There is no approved plan to update; call propose_plan first."
        return reply("Hello!")

    planning.script([reply(calls=[tool_call("update_plan", progress(["completed"]), "u1")]), sees_error])

    assert send(query="Hi").status == "answer"


def test_a_skill_that_requires_approval_still_asks_after_the_plan_change(planning) -> None:
    planning.results.update(review_document=lambda params: {"result": {"answer": "Reviewed."}})
    revision = progress(["completed", "completed"])
    revision["tasks"].append({"id": "3", "title": "Review the result", "status": "in_progress"})
    revision["reason"] = "  The user\n wants a review. "
    approved_plan(
        planning,
        reply(calls=[tool_call("update_plan", revision, "u1"), tool_call("review_document", {"title": "PNG"}, "r1")]),
    )
    assert planning.response.plan["kind"] == "task_plan"
    assert planning.response.message == "Change of plan: The user wants a review."

    second = send(plan_approved=True)

    assert second.status == "plan_ready"
    assert second.plan["skills"] == ["review_document"]
    assert [step["name"] for step in second.plan["steps"]] == ["Review Document"]
    assert planning.store[CONV]["task_plan"]["version"] == 2
    assert planning.invocations == []

    planning.script([reply("Reviewed.")])
    assert send(plan_approved=True).status == "completed"
    assert [skill for skill, _ in planning.invocations] == ["review_document"]
