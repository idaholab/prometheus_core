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

"""The compaction benchmark's script format and recorder (``evals/record.py``)."""

from __future__ import annotations

import asyncio
import copy
import datetime
import sys
import json
from dataclasses import replace
from typing import Any, Callable, Dict, List, Optional

import httpx
import pytest
import yaml

import runtime_stub  # noqa: F401  (installs prometheus_api.agent stubs)

from prometheus_api.llm_client import ChatResponse, ContextBudget, parse_finish_reason, parse_tool_calls
from prometheus_api.llm_client.compaction_eval import ProbeError, RecordedCall, Recording, RecordingClient

import conversation_store
from evals import record, skills
from evals.record import Live, Memory, Script, ScriptError, Turn, TurnError
from evals.skills import ENVIRONMENTS, SKILLS, SimulatedSkills
from orchestrator import agent_loop, runtime, task_tracking
from test_agent_loop import reply, tool_call
from workflow_library import WorkflowRegistry, get_workflow_registry
from workflow_library import registry as workflow_registry

THERMAL = {"material_id": "SS316", "temperature_c": 550}
SODIUM = {"material_id": "SS316", "environment": "liquid_sodium", "temperature_c": 550}
STEAM = {"material_id": "TZM", "environment": "steam", "temperature_c": 900}

# A thermal run, a corrosion run the user approves, a radiation run whose inputs the
# user fills in a form, a corrosion run the user rejects, and a closing question.
SCRIPT: Dict[str, Any] = {
    "rows": 3,
    "turns": [
        "Run the thermal analysis of SS316 at 550 C.",
        {"say": "Now its corrosion in liquid sodium at 550 C.", "expect": "plan_ready"},
        {"approve": True},
        {"say": "And the radiation damage of HT9.", "expect": "needs_info"},
        {"answers": {"dose_dpa": 80, "temperature_c": 450}},
        {"say": "Corrosion of TZM in steam at 900 C.", "expect": "plan_ready"},
        {"reject": True},
        "What did we find?",
    ],
    "probes": [
        {
            "id": "peak",
            "category": "result_value",
            "question": "What was the peak temperature of SS316 at 550 C?",
            "kind": "number",
            "unit": "K",
            "source": {
                "tool": "analyze_thermal",
                "where": {"material_id": "SS316"},
                "result": "result.peak_temperature_k",
            },
        },
        {"id": "mesher", "category": "decision", "question": "Which mesher did the user choose?"},
    ],
    "follow_ups": [
        {"id": "hotter", "message": "Redo the SS316 run at 600 C.", "tool": "analyze_thermal", "arguments": THERMAL},
        {
            "id": "plot",
            "message": "Plot the temperature field of the SS316 run.",
            "tool": "plot_result",
            "arguments": {
                "artifact_id": {"source": {"tool": "analyze_thermal", "result": "artifacts.0.artifact_id"}},
                "quantity": "temperature",
            },
        },
    ],
}


def _steps() -> List[Any]:
    """The model's side of ``SCRIPT``: one reply per loop call."""
    return [
        reply(calls=[tool_call("analyze_thermal", THERMAL, "c1")]),
        reply("The peak is 898.9 K."),
        reply("This needs your approval.", calls=[tool_call("analyze_corrosion", SODIUM, "c2")]),
        reply("The rate is 39.7 um/year."),
        reply(calls=[tool_call("analyze_radiation_damage", {"material_id": "HT9"}, "c3")]),
        reply("The DBTT shift is 112.5 K."),
        reply(calls=[tool_call("analyze_corrosion", STEAM, "c4")]),
        reply("One thermal, one corrosion and one radiation result."),
    ]


QUALIFY = {"material_id": "T91", "temperature_c": 550, "dose_dpa": 100}
TOO_HOT = {"material_id": "ZR4", "temperature_c": 550, "dose_dpa": 100}
COOLANT = {"material_id": "T91", "environment": "liquid_sodium", "temperature_c": 550, "exposure_hours": 20000}
QUALIFICATION, COMPATIBILITY = "workflow_material_qualification", "workflow_coolant_compatibility"

# A qualification, a coolant check the user approves, and a qualification whose thermal
# step fails: the workflow templates of ``evals/workflows``, run by the simulated skills.
WORKFLOW_SCRIPT: Dict[str, Any] = {
    "rows": 3,
    "workflows": True,
    "turns": [
        "Qualify T91 for 550 C and 100 dpa.",
        {"say": "Is T91 compatible with liquid sodium at 550 C over 20,000 hours?", "expect": "plan_ready"},
        {"approve": True},
        "Qualify ZR4 for the same conditions.",
    ],
    "probes": [
        {
            "id": "report",
            "category": "artifact_id",
            "question": "What is the artifact id of the qualification report of T91?",
            "kind": "exact",
            "source": {
                "tool": QUALIFICATION,
                "where": {"material_id": "T91"},
                "result": "final_output.artifacts.0.artifact_id",
            },
        },
        {
            "id": "rate",
            "category": "result_value",
            "question": "What corrosion rate did the coolant check of T91 give?",
            "kind": "number",
            "unit": "um/year",
            "source": {"tool": COMPATIBILITY, "result": "final_output.corrosion_rate_um_per_year"},
        },
        {
            "id": "dose",
            "category": "older_input",
            "question": "At which dose was T91 qualified?",
            "kind": "number",
            "unit": "dpa",
            "source": {"tool": QUALIFICATION, "argument": "dose_dpa"},
        },
        {
            "id": "zr4",
            "category": "error_fix",
            "question": "The qualification of ZR4 failed. What is the maximum validated temperature of ZR4?",
            "kind": "number",
            "unit": "C",
            "source": {
                "tool": QUALIFICATION,
                "where": {"material_id": "ZR4"},
                "result": "errors.0.error",
                "pattern": r"maximum (\d+) C",
            },
        },
    ],
    "follow_ups": [
        {
            "id": "again",
            "message": "Qualify HT9 for the same conditions.",
            "tool": QUALIFICATION,
            "arguments": {**QUALIFY, "material_id": "HT9"},
        },
        {
            "id": "plot",
            "message": "Plot the temperature field of the T91 qualification.",
            "tool": "plot_result",
            "arguments": {
                "artifact_id": {
                    "source": {
                        "tool": QUALIFICATION,
                        "where": {"material_id": "T91"},
                        "result": "final_output.source_artifact_ids.0",
                    }
                },
                "quantity": "temperature",
            },
        },
    ],
}


def _workflow_steps() -> List[Any]:
    """The model's side of ``WORKFLOW_SCRIPT``: one reply per loop call."""
    return [
        reply(calls=[tool_call(QUALIFICATION, QUALIFY, "w1")]),
        reply("T91 is qualified; the report is T91.pdf."),
        reply("This needs your approval.", calls=[tool_call(COMPATIBILITY, COOLANT, "w2")]),
        reply("The rate is 28.5 um/year."),
        reply(calls=[tool_call(QUALIFICATION, TOO_HOT, "w3")]),
        reply("550 C is above the validated range of ZR4."),
    ]


class Model:
    """Stands in for the ``AsyncLLMClient`` a recording is made with.

    A call that offers tools is the loop's and gets the next step; a step may be a
    function of the messages. A call without tools is the conversation's title.
    """

    def __init__(self, steps: List[Any]):
        self.steps = list(steps)
        self.turn_ids: List[Optional[str]] = []  # the turn each loop call was made in
        self.opened = self.closed = 0

    async def __aenter__(self) -> "Model":
        self.opened += 1
        return self

    async def __aexit__(self, *args: Any) -> None:
        self.closed += 1

    async def chat(
        self, messages: Any, model: Any = None, trace_tags: Any = None, *, tools: Any = None, **kwargs: Any
    ) -> ChatResponse:
        raw = reply("Alloy screening")
        if tools:
            self.turn_ids.append(task_tracking.current_turn_id())
            step = self.steps.pop(0)
            raw = step(messages) if callable(step) else step
        return ChatResponse(
            text=raw["choices"][0]["message"].get("content") or "",
            model_alias=str(model),
            provider_model="fake-1",
            usage={"prompt_tokens": 7},
            raw=raw,
            tool_calls=parse_tool_calls(raw),
            finish_reason=parse_finish_reason(raw),
        )


class Deployed:
    """Mixed into a test model: what a deployment's client adds to it. A context window
    (``None`` when unknown), and what each request took, at four characters per token."""

    window: Optional[int] = None

    async def context_window(self, alias: str) -> Optional[int]:
        return self.window

    async def resolve_model(self, alias: str) -> str:
        return ""

    async def chat(
        self, messages: Any, model: Any = None, trace_tags: Any = None, *, tools: Any = None, **kwargs: Any
    ) -> ChatResponse:
        response = await super().chat(messages, model, trace_tags, tools=tools, **kwargs)  # type: ignore[misc]
        sent = [{"role": "user", "content": messages}] if isinstance(messages, str) else messages
        prompt_tokens = ContextBudget(window=None).estimate(sent, tools=tools)
        return replace(response, usage={"prompt_tokens": prompt_tokens, "completion_tokens": 5})


class DeployedModel(Deployed, Model):
    """``Model`` for a conversation that runs live."""


def _script(**changes: Any) -> Script:
    return Script.from_dict("pilot", {**copy.deepcopy(SCRIPT), **changes})


def _workflow_script(**changes: Any) -> Script:
    return Script.from_dict("study", {**copy.deepcopy(WORKFLOW_SCRIPT), **changes})


def _record(script: Optional[Script] = None, steps: Optional[List[Any]] = None) -> Recording:
    model = Model(_steps() if steps is None else steps)
    recording = asyncio.run(record.record(script or _script(), model))
    assert model.steps == [], f"{len(model.steps)} model step(s) never ran"
    return recording


def _check(script: Script, recording: Recording) -> Any:
    return asyncio.run(record.check(script, recording))


def _results(recording: Recording) -> Dict[str, Dict[str, Any]]:
    """The tool results of the recorded conversation, by the id of their call."""
    transcript = recording.transcript(record.LOOP_ALIAS)
    return {m["tool_call_id"]: json.loads(m["content"]) for m in transcript if m["role"] == "tool"}


@pytest.fixture
def outside(monkeypatch):
    """What a recording must not reach: the registry, the agents, a client of the loop's
    own, Valkey, the network and the workflow library. Returns the names of those it did
    reach."""
    reached: List[str] = []

    def forbidden(name: str) -> Callable[..., Any]:
        def reach(*args: Any, **kwargs: Any) -> Any:
            reached.append(name)
            raise RuntimeError(f"{name} is not part of a recording")

        return reach

    monkeypatch.setattr(agent_loop, "get_capability_cache", forbidden("capability cache"))
    monkeypatch.setattr(agent_loop, "invoke_skill", forbidden("specialist agents"))
    monkeypatch.setattr(runtime, "create_llm", forbidden("model profile"))
    monkeypatch.setattr(conversation_store, "_get_conversation_store_client", forbidden("conversation store"))
    monkeypatch.setattr(runtime, "_get_status_redis_client", forbidden("status store"))
    monkeypatch.setattr(httpx, "AsyncClient", forbidden("network"))
    monkeypatch.setattr(agent_loop, "get_workflow_registry", forbidden("workflow library"))
    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", True)
    return reached


# --- the script format ---------------------------------------------------------------


def test_a_turn_is_something_the_user_says_approves_rejects_or_fills_in():
    script = _script()

    assert script.name == "pilot" and script.rows == 3 and script.workflows is False
    # Recordings are kept next to the scripts.
    assert record.RECORDINGS.parts[-3:] == ("client-agent", "evals", "recordings")
    assert script.turns[0] == Turn(say="Run the thermal analysis of SS316 at 550 C.")
    assert script.turns[1] == Turn(say="Now its corrosion in liquid sodium at 550 C.", expect=("plan_ready",))
    assert script.turns[2] == Turn(approve=True)
    assert script.turns[4] == Turn(answers={"dose_dpa": 80, "temperature_c": 450})
    assert script.turns[6] == Turn(reject=True)
    # Unless it says otherwise, a turn ends with the loop's reply.
    assert script.turns[0].expect == ("answer", "completed") == record.REPLIED
    assert [probe.id for probe in script.probes] == ["peak", "mesher"]
    assert script.probes[0].unit == ("K",) and script.probes[0].kind == "number"
    assert [follow_up.id for follow_up in script.follow_ups] == ["hotter", "plot"]
    assert script.follow_ups[0].arguments == THERMAL


def test_a_turn_becomes_the_request_the_frontend_would_send():
    said = Turn(say="Hello").request("conv-1")
    approved = Turn(approve=True).request("conv-1")
    rejected = Turn(reject=True).request("conv-1")
    filled = Turn(answers={"dose_dpa": 80}).request("conv-1")

    assert (said.conversation_id, said.query, said.plan_approved, said.plan_rejected) == (
        "conv-1",
        "Hello",
        False,
        False,
    )
    assert said.followup_answers is None
    assert (approved.query, approved.plan_approved, approved.plan_rejected) == ("", True, False)
    assert (rejected.plan_approved, rejected.plan_rejected) == (False, True)
    assert filled.followup_answers == {"dose_dpa": 80} and not filled.plan_approved


def test_a_turn_may_end_with_one_of_several_statuses():
    script = _script(turns=[{"say": "Go on.", "expect": ["answer", "plan_ready"]}])

    assert script.turns[0].expect == ("answer", "plan_ready")


def test_a_script_without_probes_and_follow_ups_is_complete():
    script = Script.from_dict("bare", {"turns": ["Hello."]})

    assert (script.probes, script.follow_ups, script.rows) == ((), (), record.DEFAULT_ROWS)
    assert script.workflows is False


def test_a_script_may_ask_for_the_workflow_templates():
    assert _workflow_script().workflows is True
    assert _script(workflows=True).workflows is True and _script(workflows=False).workflows is False
    # The templates are kept next to the scripts.
    assert record.WORKFLOWS.parts[-3:] == ("client-agent", "evals", "workflows")


@pytest.mark.parametrize(
    ("turn", "problem"),
    [
        (7, "a turn is a text or a mapping, not 7"),
        ({"say": ""}, "a turn is one of say, approve, reject, answers"),
        ({"expect": "answer"}, "a turn is one of say, approve, reject, answers"),
        ({"approve": False}, "a turn is one of"),
        ({"approve": "yes"}, "a turn is one of"),
        ({"reject": "no"}, "a turn is one of"),
        ({"say": 7}, "a turn is one of"),
        ({"answers": ["dose_dpa"]}, "a turn is one of"),
        ({"say": "Go on.", "approve": True}, "a turn is one of"),
        ({"say": "Go on.", "approve": "yes"}, "a turn is one of"),
        (
            {"say": "Go on.", "expected": "answer"},
            "with an optional expect; got {'say': 'Go on.', 'expected': 'answer'}",
        ),
        ({"say": "Go on.", "expect": "done"}, "expect is one or more of needs_info, plan_ready"),
        ({"say": "Go on.", "expect": ["answer", "done"]}, "expect is one or more of"),
        ({"say": "Go on.", "expect": []}, "expect is one or more of"),
        ({"say": "Go on.", "expect": None}, "expect is one or more of"),
        (
            {"answers": {"start_date": datetime.date(2026, 1, 1)}},
            "the answers of a form are plain JSON values (a date needs quotes): Object of type date",
        ),
        ({"answers": {"dates": [datetime.date(2026, 1, 1)]}}, "the answers of a form are plain JSON values"),
        ({"answers": {"dose_dpa": float("nan")}}, "the answers of a form are plain JSON values"),
        ({"answers": {"dose_dpa": 80, 1: 450}}, "the answers of a form are plain JSON values"),
    ],
)
def test_a_malformed_turn_is_refused_with_its_number(turn, problem):
    with pytest.raises(ScriptError) as error:
        _script(turns=["Hello.", turn])

    assert str(error.value).startswith("pilot, turn 2: ") and problem in str(error.value)


@pytest.mark.parametrize(
    ("data", "problem"),
    [
        (["Hello."], "pilot: a script is a mapping with some of: rows, workflows, turns, probes, follow_ups"),
        ({"turns": ["Hello."], "probe": []}, "pilot: a script is a mapping with some of"),
        ({}, "pilot: a script needs a list of turns"),
        ({"turns": []}, "pilot: a script needs a list of turns"),
        ({"turns": "Hello."}, "pilot: a script needs a list of turns"),
        ({"turns": ["Hello."], "rows": 0}, "pilot: rows is a number of table rows, not 0"),
        ({"turns": ["Hello."], "rows": True}, "pilot: rows is a number of table rows, not True"),
        ({"turns": ["Hello."], "rows": "60"}, "pilot: rows is a number of table rows, not '60'"),
        ({"turns": ["Hello."], "workflows": "yes"}, "pilot: workflows is true or false, not 'yes'"),
        ({"turns": ["Hello."], "workflows": 1}, "pilot: workflows is true or false, not 1"),
        ({"turns": ["Hello."], "workflows": None}, "pilot: workflows is true or false, not None"),
        ({"turns": ["Hello."], "probes": ["peak"]}, "pilot: every probe and every follow-up is a mapping"),
        ({"turns": ["Hello."], "follow_ups": ["hotter"]}, "pilot: every probe and every follow-up is a mapping"),
        (
            {"turns": ["Hello."], "follow_ups": [{"id": "hotter", "message": "Redo it."}]},
            "pilot: a follow-up has id, message, tool and arguments: ",
        ),
        (
            {"turns": ["Hello."], "follow_ups": [{"id": "a", "message": "b", "tool": "c", "args": {}}]},
            "pilot: a follow-up has id, message, tool and arguments: ",
        ),
    ],
)
def test_a_malformed_script_is_refused(data, problem):
    with pytest.raises(ScriptError) as error:
        Script.from_dict("pilot", data)

    assert str(error.value).startswith(problem)


def test_a_malformed_probe_is_refused_as_the_kit_refuses_it():
    with pytest.raises(ProbeError, match="unknown category 'trivia'"):
        _script(probes=[{"id": "peak", "category": "trivia", "question": "?"}])


def test_the_digest_names_what_the_user_sends():
    digest = _script().digest
    turns = copy.deepcopy(SCRIPT["turns"])

    assert len(digest) == 16 and digest == _script().digest
    # The same conversation: only what is asked about it, or expected of it, differs.
    assert _script(probes=[], follow_ups=[]).digest == digest
    assert _script(turns=[turns[0], turns[1]["say"], *turns[2:]]).digest == digest
    assert _script(turns=[{"say": turns[0], "expect": ["answer", "error"]}, *turns[1:]]).digest == digest
    # A form's values are sent as a mapping: their order says nothing.
    assert _script(turns=[*turns[:4], {"answers": {"temperature_c": 450, "dose_dpa": 80}}, *turns[5:]]).digest == digest
    # Another conversation.
    assert _script(rows=4).digest != digest
    assert _script(turns=turns[:-1]).digest != digest
    assert _script(turns=[*turns[:-1], "What did we find out?"]).digest != digest
    assert _script(turns=[*turns[:2], {"reject": True}, *turns[3:]]).digest != digest
    assert _script(turns=[*turns[:4], {"answers": {"dose_dpa": 81, "temperature_c": 450}}, *turns[5:]]).digest != digest
    # An approval is not a rejection.
    assert _script(turns=[{"approve": True}]).digest != _script(turns=[{"reject": True}]).digest


def test_the_digest_names_the_workflow_templates_only_when_they_are_offered():
    digest = _script().digest

    # As it was before a script could ask for them: the recordings made then still match.
    assert digest == "9416538c2f49299c" == _script(workflows=False).digest
    # Another conversation: the loop is offered other tools.
    assert _script(workflows=True).digest not in (digest, _script(workflows=True, rows=4).digest)
    assert _script(workflows=True).digest == _script(workflows=True, probes=[], follow_ups=[]).digest


def test_a_script_is_loaded_from_yaml_and_named_after_its_file(tmp_path):
    path = tmp_path / "screening.yaml"
    path.write_text(yaml.safe_dump(SCRIPT), encoding="utf-8")

    script = Script.load(path)

    assert script.name == "screening"
    assert (script.turns, script.probes, script.follow_ups) == (_script().turns, _script().probes, _script().follow_ups)
    assert script.digest == _script().digest


# --- recording -----------------------------------------------------------------------


def test_a_recording_holds_every_model_call_of_the_conversation(outside):
    script = _script()

    recording = _record(script)

    assert outside == []
    assert (recording.name, recording.metadata) == ("pilot", {"script": script.digest})
    # The title of the conversation, then the loop's calls: only those offer tools.
    assert [call.alias for call in recording.calls] == ["small", *["medium"] * 8]
    loop = recording.loop_calls(record.LOOP_ALIAS)
    assert loop == recording.calls[1:]
    for call in loop:
        assert [tool["function"]["name"] for tool in call.tools] == [agent_loop.ASK_USER_TOOL, *SKILLS]
        assert (call.tool_choice, call.kwargs) == ("auto", {"max_tokens": agent_loop.MAX_OUTPUT_TOKENS})
        assert call.provider_model == "fake-1" and call.error is None
    assert [message["role"] for message in loop[0].messages] == ["system", "user"]
    assert loop[0].messages[1]["content"] == "Run the thermal analysis of SS316 at 550 C."
    assert [len(call.messages) for call in loop] == [2, 4, 6, 8, 10, 12, 14, 17]
    transcript = recording.transcript(record.LOOP_ALIAS)
    assert [message["role"] for message in transcript[1:]] == [
        *("user", "assistant", "tool", "assistant") * 3,
        *("user", "assistant", "tool"),
        *("user", "assistant"),
    ]
    assert transcript[-1]["content"] == "One thermal, one corrosion and one radiation result."


def test_the_skills_are_the_simulated_ones_with_the_scripts_rows():
    thermal = _results(_record())["c1"]

    assert thermal["status"] == "succeeded"
    assert thermal["summary"] == "SS316 at 550 C: peak temperature 898.9 K, maximum stress 106.1 MPa."
    assert len(json.loads(thermal["result"])["nodes"]) == 3
    assert [artifact["name"] for artifact in thermal["artifacts"]] == ["thermal_SS316_550C.e"]
    assert len(json.loads(_results(_record(_script(rows=5)))["c1"]["result"])["nodes"]) == 5


def test_an_approval_a_form_and_a_rejection_go_through_the_loop():
    results = _results(_record())

    # Approved: the corrosion analysis ran.
    assert results["c2"]["status"] == "succeeded" and "39.7 um/year" in results["c2"]["summary"]
    # The form's values are part of what ran, and the result says who supplied them.
    assert results["c3"]["inputs"] == {"dose_dpa": 80, "temperature_c": 450}
    assert results["c3"]["input_sources"] == {"material_id": "model", "dose_dpa": "user", "temperature_c": "user"}
    assert results["c3"]["summary"] == "HT9 at 80 dpa and 450 C: DBTT shift 112.5 K, swelling 5.38 %."
    # Rejected: the call never ran.
    assert results["c4"] == {"status": "rejected", "message": "The user rejected this call."}


def test_the_artifacts_of_earlier_results_reach_the_system_prompt():
    recording = _record()
    artifact = _results(recording)["c1"]["artifacts"][0]
    first, last = (call.messages[0]["content"] for call in recording.loop_calls()[:: len(recording.loop_calls()) - 1])

    assert artifact["artifact_id"] not in first
    assert f"- {artifact['artifact_id']}: thermal_SS316_550C.e (application/x-exodus)" in last


def test_each_request_runs_as_a_turn_of_its_own():
    model = Model(_steps())

    async def run() -> Any:
        await record.record(_script(), model)
        return task_tracking.current_turn()

    # No turn is left behind for whatever the caller does next.
    assert asyncio.run(run()) is None
    first, second, *others = model.turn_ids
    # The first request took two loop calls; every later call is another request's.
    assert first == second and first.startswith("turn_")
    assert len({first, *others}) == 7 and all(others)


def test_no_message_is_trimmed():
    turns = [f"Question {number}." for number in range(1, 46)]
    steps = [reply(f"Answer {number}.") for number in range(1, 46)]

    recording = _record(_script(turns=turns, probes=[], follow_ups=[]), steps)

    last = recording.loop_calls()[-1]
    assert len(last.messages) == 90 > agent_loop.MAX_TRANSCRIPT_MESSAGES
    assert last.messages[1]["content"] == "Question 1."
    assert len(recording.transcript()) == 91


def test_compaction_stays_off_whatever_the_environment_says(monkeypatch):
    # With the flag on, the loop would ask the client for its context window.
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION", "true")
    assert runtime.compaction_enabled()

    recording = _record()

    assert len(recording.loop_calls()) == 8
    assert runtime.compaction_enabled()


def test_the_task_plan_stays_off_whatever_the_environment_says(monkeypatch):
    # The service reads ``ORCHESTRATOR_TASK_PLAN`` when it starts. With it on, the loop is
    # offered ``propose_plan`` and ``update_plan`` and its system prompt says how to plan.
    plain = _record().to_dict()
    monkeypatch.setattr(runtime, "ENABLE_TASK_PLAN", True)

    recording = _record()

    offered = {tool["function"]["name"] for call in recording.loop_calls() for tool in call.tools}
    assert not offered & {agent_loop.PROPOSE_PLAN_TOOL, agent_loop.UPDATE_PLAN_TOOL}
    # The same conversation, message for message.
    assert (recording.to_dict()["messages"], recording.to_dict()["tools"]) == (plain["messages"], plain["tools"])
    assert runtime.ENABLE_TASK_PLAN is True


def test_a_live_conversation_runs_without_the_task_plan_too(monkeypatch):
    monkeypatch.setattr(runtime, "ENABLE_TASK_PLAN", True)
    seen: List[Any] = []

    def look(messages: Any) -> Any:
        seen.append(runtime.ENABLE_TASK_PLAN)
        return reply("Done.")

    _converse(
        Live(compaction=True, threshold_tokens=50_000), _script(turns=["Hello."], probes=[], follow_ups=[]), [look]
    )

    assert seen == [False] and runtime.ENABLE_TASK_PLAN is True


def test_the_client_is_left_open_for_the_caller():
    model = Model(_steps())

    asyncio.run(record.record(_script(), model))

    assert (model.opened, model.closed) == (0, 0)


def test_the_same_script_records_the_same_conversation():
    def recorded() -> Dict[str, Any]:
        data = _record().to_dict()
        for call in data["calls"]:
            call["seconds"] = 0.0
        return data

    assert recorded() == recorded()


REPLACED = [
    (agent_loop, "get_capability_cache"),
    (agent_loop, "invoke_skill"),
    (agent_loop, "MAX_TRANSCRIPT_MESSAGES"),
    (conversation_store, "_get_conversation_store_client"),
    (runtime, "create_llm"),
    (runtime, "store_status_update"),
    (runtime, "compaction_enabled"),
    (runtime, "compaction_threshold_tokens"),
    (runtime, "ENABLE_WORKFLOW_LIBRARY"),
    (runtime, "ENABLE_TASK_PLAN"),
    (workflow_registry, "_workflow_registry"),
]


def _surroundings() -> List[Any]:
    return [getattr(module, name) for module, name in REPLACED]


def test_the_loops_surroundings_are_replaced_only_while_it_records(monkeypatch, tmp_path):
    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", True)
    monkeypatch.setattr(runtime, "ENABLE_TASK_PLAN", True)
    # The registry of the process, which a service fills from its own directory.
    monkeypatch.setattr(workflow_registry, "_workflow_registry", WorkflowRegistry(str(tmp_path)))
    before = _surroundings()
    during: List[Any] = []

    def look(messages: Any) -> Any:
        during.extend(_surroundings())
        return reply("Done.")

    _record(_script(turns=["Hello."], probes=[], follow_ups=[]), [look])

    assert len(during) == len(before) == 11
    assert all(inside is not original for inside, original in zip(during, before))
    assert all(after is original for after, original in zip(_surroundings(), before))
    # Without ``workflows`` the library is off, and no registry is there to ask. The
    # task plan is off as well.
    assert during[-3:] == [False, False, None]


def test_the_loops_surroundings_are_put_back_when_a_recording_stops():
    before = _surroundings()

    with pytest.raises(ScriptError):
        _record(_script(turns=[{"say": "Hello.", "expect": "plan_ready"}]), [reply("No.")])

    assert all(after is original for after, original in zip(_surroundings(), before))
    assert agent_loop.MAX_TRANSCRIPT_MESSAGES == 80


def test_a_turn_that_ends_another_way_stops_the_recording():
    steps = [reply(calls=[tool_call("analyze_thermal", THERMAL, "c1")]), reply("The peak is 898.9 K."), reply("No.")]

    with pytest.raises(TurnError) as error:
        _record(steps=steps)

    assert str(error.value) == "pilot, turn 2: ended with answer, not plan_ready: No."
    # A script error that says where the conversation left its script.
    assert isinstance(error.value, ScriptError) and error.value.turn == 2


def test_a_turn_that_fails_stops_the_recording():
    def broken(messages: Any) -> Any:
        raise RuntimeError("the provider is down")

    with pytest.raises(ScriptError) as error:
        _record(_script(turns=["Hello."]), [broken])

    assert str(error.value) == (
        "pilot, turn 1: ended with error, not answer or completed: Error processing request: the provider is down"
    )


def test_a_turn_may_end_with_any_status_it_expects():
    script = _script(
        turns=[{"say": "Corrosion of SS316.", "expect": ["answer", "plan_ready"]}], probes=[], follow_ups=[]
    )

    paused = _record(script, [reply(calls=[tool_call("analyze_corrosion", SODIUM, "c1")])])
    answered = _record(script, [reply("Which environment?")])

    assert paused.loop_calls()[0].tool_calls[0]["name"] == "analyze_corrosion"
    assert answered.loop_calls()[0].text == "Which environment?"


# --- a live conversation -------------------------------------------------------------


def _converse(live: Live, script: Optional[Script] = None, steps: Optional[List[Any]] = None) -> Memory:
    """*script*'s conversation, run as the service runs it; what its store holds."""
    model, memory = DeployedModel(_steps() if steps is None else steps), Memory()
    # The client's ``medium`` and ``small`` are the recording client's, as in a recording.
    asyncio.run(record.converse(script or _script(), RecordingClient(model), memory=memory, live=live))
    assert model.steps == [], f"{len(model.steps)} model step(s) never ran"
    return memory


def _whole(memory: Memory) -> List[Dict[str, Any]]:
    """Every message the conversation ever stored, as the loop would send them."""
    return agent_loop.llm_view(list(memory.messages.values()))[0]


def test_a_live_conversation_runs_with_its_own_settings_whatever_the_environment_says(monkeypatch):
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION", "false")
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS", "999")
    seen: List[Any] = []
    script = _script(turns=["Hello."], probes=[], follow_ups=[])

    def look(messages: Any) -> Any:
        seen.append(
            (runtime.compaction_enabled(), runtime.compaction_threshold_tokens(), agent_loop.MAX_TRANSCRIPT_MESSAGES)
        )
        return reply("Done.")

    _converse(Live(compaction=True, threshold_tokens=50_000), script, [look])
    _converse(Live(compaction=False, threshold_tokens=50_000), script, [look])
    _converse(Live(compaction=True), script, [look])
    _record(script, [look])

    # Live, the loop keeps its own limit, which counts only without compaction; a
    # recording never trims and never compacts.
    limit = agent_loop.MAX_TRANSCRIPT_MESSAGES
    assert seen == [
        (True, 50_000, limit),
        (False, 50_000, limit),
        (True, None, limit),
        (False, None, sys.maxsize),
    ]
    assert (runtime.compaction_enabled(), runtime.compaction_threshold_tokens()) == (False, 999)


def test_a_live_conversation_compacts_above_its_threshold_and_its_store_keeps_it_whole():
    recorded = _record().transcript()
    floor = ContextBudget(window=None).estimate(recorded[:1], tools=_record().loop_calls()[0].tools)

    off = _converse(Live(compaction=False))
    # 600 tokens above the system prompt and the tools. The transcript passes that at
    # its fifth request and ends at 961.
    on = _converse(Live(compaction=True, threshold_tokens=floor + 600))

    assert off.document["compaction"] is None and len(off.document["llm_messages"]) == 17
    assert on.document["compaction"]["generation"] >= 1
    assert json.dumps(on.document["llm_messages"]) != json.dumps(off.document["llm_messages"])
    # The store still has every message as it was first stored: the conversation in full.
    assert _whole(on) == _whole(off) == recorded[1:]


def test_a_live_conversation_trims_at_the_loops_limit_where_compaction_does_not_bound_it(monkeypatch):
    monkeypatch.setattr(agent_loop, "MAX_TRANSCRIPT_MESSAGES", 4)
    turns = [f"Question {number}." for number in range(1, 6)]
    script = _script(turns=turns, probes=[], follow_ups=[])

    def steps() -> List[Any]:
        return [reply(f"Answer {number}.") for number in range(1, 6)]

    trimmed = _converse(Live(compaction=False), script, steps())
    whole = _converse(Live(compaction=True, threshold_tokens=1_000_000), script, steps())
    # An unknown window and no threshold: nothing would ever be compacted.
    bounded = _converse(Live(compaction=True), script, steps())

    assert [message["content"] for message in trimmed.document["llm_messages"]] == [
        "Question 4.",
        "Answer 4.",
        "Question 5.",
        "Answer 5.",
    ]
    # A threshold far above the conversation: nothing is compacted, and nothing is dropped.
    assert len(whole.document["llm_messages"]) == 10 and whole.document["compaction"] is None
    # Without a trigger the limit stays, as it does without compaction.
    assert [message["content"] for message in bounded.document["llm_messages"]] == [
        message["content"] for message in trimmed.document["llm_messages"]
    ]
    assert (bounded.document["compaction_trigger"], whole.document["compaction_trigger"]) == (False, True)
    # The store keeps the whole conversation in every case.
    assert len(trimmed.messages) == len(whole.messages) == len(bounded.messages) == 10


def test_the_store_keeps_every_message_as_it_was_first_stored():
    memory = Memory()
    first = {"llm_messages": [{"msg_id": "m1", "role": "tool", "content": "the whole result"}]}
    later = {"llm_messages": [{"msg_id": "m1", "role": "tool", "content": "[stub]"}, {"msg_id": "m2", "role": "user"}]}

    memory.set("conversation:c", json.dumps(first))
    memory.set("conversation:c", json.dumps(later))
    memory.set("conversation:c", json.dumps({"llm_messages": later["llm_messages"][1:], "compaction": {}}))

    assert [message.get("content") for message in memory.messages.values()] == ["the whole result", None]
    assert memory.document == {"llm_messages": [{"msg_id": "m2", "role": "user"}], "compaction": {}}
    assert json.loads(memory.get("conversation:c")) == memory.document


def test_the_stores_compaction_lock_is_always_free():
    lock = Memory().lock("compaction-lock:c", timeout=120, thread_local=False)

    assert lock.acquire(blocking=False) is True
    assert lock.release() is None


# --- workflow templates --------------------------------------------------------------


def _workflow_record(script: Optional[Script] = None, steps: Optional[List[Any]] = None) -> Recording:
    return _record(script or _workflow_script(), _workflow_steps() if steps is None else steps)


def _template(**changes: Any) -> Dict[str, Any]:
    """A workflow template of one step, as its YAML document."""
    step = {"id": "thermal", "skill_id": "analyze_thermal", "params": {"material_id": {"from": "input.material_id"}}}
    return {"id": "peak", "name": "Peak", "version": "1", "description": "One thermal run.", "steps": [step], **changes}


def test_the_committed_templates_compile_against_the_simulated_skills():
    library = asyncio.run(record._library(SimulatedSkills()))

    assert library.snapshot.errors == []
    assert {workflow.id: workflow.required_input_paths for workflow in library.list_all()} == {
        "coolant_compatibility": ["environment", "exposure_hours", "material_id", "temperature_c"],
        "material_qualification": ["dose_dpa", "material_id", "temperature_c"],
    }
    needs_approval = {workflow.id: workflow.definition.metadata.requires_approval for workflow in library.list_all()}
    assert needs_approval == {"coolant_compatibility": True, "material_qualification": False}


def test_the_templates_are_offered_as_tools_after_the_skills():
    recording = _workflow_record()

    loop = recording.loop_calls(record.LOOP_ALIAS)
    for call in loop:
        names = [tool["function"]["name"] for tool in call.tools]
        assert names == [agent_loop.ASK_USER_TOOL, *SKILLS, QUALIFICATION, COMPATIBILITY]
    tools = {tool["function"]["name"]: tool["function"] for tool in loop[0].tools}
    # A template's inputs, typed and described as the simulated skills declare them.
    assert list(tools[QUALIFICATION]["parameters"]["properties"]) == ["material_id", "temperature_c", "dose_dpa"]
    assert tools[QUALIFICATION]["description"].endswith(
        "\nSteps: get_material_properties, analyze_thermal, analyze_radiation_damage, compile_report"
    )
    assert tools[COMPATIBILITY]["parameters"]["properties"]["environment"]["enum"] == list(ENVIRONMENTS)
    assert tools[COMPATIBILITY]["description"].endswith("\nRequires user approval before it runs.")


def test_a_template_runs_its_steps_through_the_simulated_skills():
    recording = _workflow_record()
    done = _results(recording)["w1"]

    assert (done["status"], done["errors"]) == ("succeeded", [])
    assert done["step_statuses"] == dict.fromkeys(["properties", "thermal", "radiation", "report"], "succeeded")
    # What the loop keeps of a workflow is the result of its final step: here the report.
    report = json.loads(done["final_output"])
    assert done["summary"] == report["message"] == "Report 'T91' compiled from 1 artifacts."
    assert [artifact["name"] for artifact in report["artifacts"]] == ["T91.pdf"]
    # The other steps ran too: the system prompt lists their artifacts and their inputs.
    prompt = recording.transcript(record.LOOP_ALIAS)[0]["content"]
    assert f"- {report['source_artifact_ids'][0]}: thermal_T91_550C.e (application/x-exodus)" in prompt
    assert '- analyze_radiation_damage: {"material_id": "T91", "dose_dpa": 100, "temperature_c": 550}' in prompt


def test_a_template_that_needs_approval_waits_for_it_once():
    recording = _workflow_record()
    checked = _results(recording)["w2"]

    # The turn ended with the plan, as the script expects, and the approval ran both
    # steps: the corrosion step did not ask again, as the skill alone would.
    assert checked["step_statuses"] == {"limits": "succeeded", "corrosion": "succeeded"}
    assert checked["summary"] == (
        "T91 in liquid_sodium at 550 C: corrosion rate 28.5 um/year, wall loss 65.1 um after 20000 h."
    )
    assert json.loads(checked["final_output"])["artifacts"][0]["name"] == "corrosion_T91_liquid_sodium.csv"
    # The approval is a request without a message: the paused call got its result.
    assert [len(call.messages) for call in recording.loop_calls()] == [2, 4, 6, 8, 10, 12]


def test_a_step_that_fails_stops_its_workflow():
    failed = _results(_workflow_record())["w3"]

    assert (failed["status"], failed["final_output"]) == ("failed", "null")
    assert failed["step_statuses"] == {
        "properties": "succeeded",
        "thermal": "failed",
        "radiation": "blocked",
        "report": "blocked",
    }
    assert failed["errors"] == [
        {
            "step_id": "thermal",
            "skill_id": "analyze_thermal",
            "error": "550 C is above the validated range of ZR4 (maximum 400 C).",
        }
    ]


def test_a_conversation_with_templates_records_the_same_again():
    # The library's executor notes when each step finished; none of that reaches the model.
    def recorded() -> Dict[str, Any]:
        data = _workflow_record().to_dict()
        for call in data["calls"]:
            call["seconds"] = 0.0
        return data

    assert recorded() == recorded()


def test_the_library_is_the_recordings_own_while_it_records(monkeypatch, tmp_path):
    process = WorkflowRegistry(str(tmp_path))
    monkeypatch.setattr(workflow_registry, "_workflow_registry", process)
    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", False)
    during: List[Any] = []

    def look(messages: Any) -> Any:
        during.extend([runtime.ENABLE_WORKFLOW_LIBRARY, get_workflow_registry()])
        return reply("Done.")

    _workflow_record(_workflow_script(turns=["Hello."], probes=[], follow_ups=[]), [look])

    enabled, library = during
    assert enabled is True and library is not process
    assert (library.workflows_dir, library.strict) == (record.WORKFLOWS, True)
    assert [workflow.id for workflow in library.list_all()] == ["coolant_compatibility", "material_qualification"]
    # Put back: the library of the process is the one it was, and as it was.
    assert (runtime.ENABLE_WORKFLOW_LIBRARY, get_workflow_registry()) == (False, process)
    assert process.list_all() == [] and list(tmp_path.iterdir()) == []


def test_a_recording_with_templates_reaches_nothing_outside_either(outside, monkeypatch):
    # The loop may ask for the library now, and gets the recording's: using the one of
    # the process would fail the turn. The network is the health check of an agent's
    # template (``verify_workflow_source_health``), which the loop runs before each workflow.
    monkeypatch.setattr(agent_loop, "get_workflow_registry", get_workflow_registry)
    monkeypatch.setattr(workflow_registry, "_workflow_registry", object())

    recording = _workflow_record()

    assert outside == []
    assert [call.error for call in recording.calls] == [None] * 7


@pytest.mark.parametrize(
    ("template", "problem"),
    [
        (
            _template(steps=[{"id": "mesh", "skill_id": "generate_mesh"}]),
            "peak.yaml: Workflow 'peak' step 'mesh' references unknown skill 'generate_mesh'",
        ),
        (_template(steps=[]), "peak.yaml: Workflow 'peak' has no steps"),
        (
            _template(metadata={"source_agent_id": "thermal-agent"}),
            "peak.yaml: names a source agent, which a recording does not reach",
        ),
        (
            _template(metadata={"source_agent_url": "http://thermal-agent:8000"}),
            "peak.yaml: names a source agent, which a recording does not reach",
        ),
    ],
    ids=["unknown skill", "no steps", "an agent's template", "an agent's address"],
)
def test_a_template_that_cannot_be_offered_stops_the_recording_before_its_first_call(
    monkeypatch, tmp_path, template, problem
):
    monkeypatch.setattr(record, "WORKFLOWS", tmp_path)
    (tmp_path / "peak.yaml").write_text(yaml.safe_dump(template), encoding="utf-8")
    before = _surroundings()
    model = Model([reply("Never asked.")])

    with pytest.raises(ScriptError) as error:
        asyncio.run(record.record(_workflow_script(), model))

    assert str(error.value) == f"{tmp_path}: {problem}"
    assert len(model.steps) == 1 and model.turn_ids == []
    assert all(after is original for after, original in zip(_surroundings(), before))
    # A script that does not ask for templates never reads them.
    assert len(_record().loop_calls()) == 8


def test_the_templates_are_read_from_their_directory(monkeypatch, tmp_path):
    monkeypatch.setattr(record, "WORKFLOWS", tmp_path)
    (tmp_path / "peak.yaml").write_text(yaml.safe_dump(_template()), encoding="utf-8")
    script = _workflow_script(turns=["Hello."], probes=[], follow_ups=[])

    offered = _workflow_record(script, [reply("Done.")]).loop_calls()[0].tools

    assert [tool["function"]["name"] for tool in offered] == [agent_loop.ASK_USER_TOOL, *SKILLS, "workflow_peak"]


# --- checking a recording against its script -----------------------------------------


def test_the_probes_and_follow_ups_are_bound_to_the_recording():
    script = _script()
    recording = _record(script)

    facts, follow_ups = _check(script, recording)

    peak, mesher = facts
    transcript = recording.transcript()
    assert (peak.probe.id, peak.expected) == ("peak", ("898.9",))
    assert transcript[peak.index]["tool_call_id"] == "c1"
    # Never stated: no answer and no message.
    assert (mesher.expected, mesher.index) == ((), None)
    artifact = _results(recording)["c1"]["artifacts"][0]["artifact_id"]
    assert [follow_up.id for follow_up in follow_ups] == ["hotter", "plot"]
    assert follow_ups[0].arguments == THERMAL
    assert follow_ups[1].arguments == {"artifact_id": artifact, "quantity": "temperature"}


def test_the_results_and_the_inputs_of_a_workflow_are_bound():
    script = _workflow_script()
    recording = _workflow_record(script)

    facts, follow_ups = _check(script, recording)

    report = json.loads(_results(recording)["w1"]["final_output"])
    transcript = recording.transcript()
    assert {fact.probe.id: fact.expected for fact in facts} == {
        "report": (report["artifacts"][0]["artifact_id"],),
        "rate": ("28.5",),
        "dose": ("100",),
        "zr4": ("400",),
    }
    # A result is in the workflow's tool result, an input in the call that started it.
    assert [transcript[fact.index].get("tool_call_id") for fact in facts] == ["w1", "w2", None, "w3"]
    assert transcript[facts[2].index]["tool_calls"][0]["id"] == "w1"
    assert follow_ups[0].arguments == {**QUALIFY, "material_id": "HT9"}
    # The temperature field of the thermal step, which the report names as its source.
    assert follow_ups[1].arguments == {"artifact_id": report["source_artifact_ids"][0], "quantity": "temperature"}


def test_a_recording_of_other_turns_is_refused():
    recording = _record()

    with pytest.raises(ScriptError) as error:
        _check(_script(rows=4), recording)

    assert str(error.value) == "pilot: the recording is of other turns than the script's; record it again"
    # Probes and follow-ups may change after a recording.
    assert _check(_script(probes=[], follow_ups=[]), recording) == ([], [])


def test_a_probe_that_points_at_nothing_is_refused():
    lost = {**SCRIPT["probes"][0], "source": {"tool": "analyze_radiation_damage", "nth": 2, "result": "summary"}}

    with pytest.raises(ProbeError, match="the transcript has 1 calls of 'analyze_radiation_damage', not 2"):
        _check(_script(probes=[lost]), _record())


def test_a_follow_up_for_a_tool_the_loop_does_not_offer_is_refused():
    follow_ups = [
        {"id": "mesh", "message": "Mesh it.", "tool": "generate_mesh"},
        SCRIPT["follow_ups"][0],
        {"id": "weld", "message": "Weld it.", "tool": "weld"},
    ]

    with pytest.raises(ScriptError) as error:
        _check(_script(follow_ups=follow_ups), _record())

    assert str(error.value) == "pilot: the loop has no tool for the follow-ups mesh, weld"


def test_a_follow_up_that_points_at_nothing_is_refused():
    follow_up = {
        "id": "plot",
        "message": "Plot it.",
        "tool": "plot_result",
        "arguments": {
            "artifact_id": {"source": {"tool": "run_temperature_sweep", "result": "artifacts.0.artifact_id"}}
        },
    }

    with pytest.raises(
        ProbeError, match="Probe 'plot.artifact_id': the transcript has 0 calls of 'run_temperature_sweep'"
    ):
        _check(_script(follow_ups=[follow_up]), _record())


def test_a_recording_that_a_replay_cannot_walk_is_refused():
    script = _script()
    recording = _record(script)
    title = Recording(name="pilot", metadata={"script": script.digest}, calls=recording.calls[:1])
    loop = recording.loop_calls()
    # As a trimmed list would be: a later call that does not start with the earlier one.
    cut = RecordedCall(**{**loop[3].__dict__, "messages": loop[3].messages[2:]})
    trimmed = Recording(name="pilot", metadata={"script": script.digest}, calls=[*loop[:3], cut])

    with pytest.raises(ValueError, match="Nothing to replay: no calls"):
        _check(script, title)
    with pytest.raises(ValueError, match="The calls do not continue one message list"):
        _check(script, trimmed)


# --- a recording against the code as it is now ---------------------------------------


def _stale(script: Script, recording: Recording) -> Optional[str]:
    return asyncio.run(record.stale(script, recording))


def _hello() -> Script:
    return _script(turns=["Run the thermal analysis of SS316 at 550 C."], probes=[], follow_ups=[])


def test_a_recording_of_the_code_as_it_is_now_is_not_stale(outside):
    script = _script()
    recording = _record(script)
    saved = json.dumps(recording.to_dict())

    assert _stale(script, recording) is None
    # The recorded replies were enough: no model and nothing else outside was reached.
    assert outside == []
    assert json.dumps(recording.to_dict()) == saved


def test_a_recording_with_templates_is_not_stale_either():
    assert _stale(_workflow_script(), _workflow_record()) is None


def test_a_conversation_that_ends_waiting_for_the_user_is_run_again_too():
    script = _script(turns=[{"say": "Corrosion of SS316.", "expect": "plan_ready"}], probes=[], follow_ups=[])
    recording = _record(script, [reply(calls=[tool_call("analyze_corrosion", SODIUM, "c1")])])

    assert _stale(script, recording) is None


def test_a_reply_is_given_again_as_the_loop_stored_it():
    """A provider's reply holds more than a recorded call keeps of it."""
    thinking = reply(calls=[tool_call("analyze_thermal", THERMAL, "c1")])
    thinking["choices"][0]["message"]["thinking_blocks"] = [{"type": "thinking", "thinking": "SS316 first."}]
    recording = _record(_hello(), [thinking, reply("The peak is 898.9 K.")])

    stored = recording.loop_calls()[1].messages[-2]
    assert stored["thinking_blocks"] and "thinking_blocks" not in recording.loop_calls()[0].answer()
    assert _stale(_hello(), recording) is None

    # The loop keeps a reply as its own: what it does to one does not reach the recording.
    stand_in = record._Recorded(recording)
    title, given = [asyncio.run(stand_in.chat([], model=call.alias)) for call in recording.calls[:2]]
    assert title.text == "Alloy screening" and not title.tool_calls
    message = given.raw["choices"][0]["message"]
    assert message == stored and given.tool_calls[0].id == "c1"
    message["thinking_blocks"][0]["thinking"] = message["tool_calls"][0]["id"] = "changed"
    assert stored["thinking_blocks"] == [{"type": "thinking", "thinking": "SS316 first."}]
    assert stored["tool_calls"][0]["id"] == "c1"


def test_the_recorded_replies_come_back_as_they_were():
    """Run again on its own replies, a conversation is recorded as it was."""
    for script, recording in ((_script(), _record()), (_workflow_script(), _workflow_record())):
        again = asyncio.run(record.record(script, record._Recorded(recording)))

        assert [replace(call, seconds=0.0) for call in again.calls] == [
            replace(call, seconds=0.0) for call in recording.calls
        ]
        assert again.metadata == recording.metadata


def test_a_reply_the_loop_did_not_store_is_given_as_the_call_has_it():
    script = _script(turns=[{"say": "Hello.", "expect": "error"}, "Hello again."], probes=[], follow_ups=[])
    recording = _record(script, [reply(""), reply("Hello.")])
    stand_in = record._Recorded(recording)

    given = [asyncio.run(stand_in.chat([], model=call.alias)) for call in recording.calls]

    # The title, an empty answer (the next message is the user's) and the last answer.
    assert [response.raw["choices"][0]["message"] for response in given] == [
        {"role": "assistant", "content": "Alloy screening"},
        {},
        {"role": "assistant", "content": "Hello."},
    ]
    assert [response.text for response in given] == ["Alloy screening", "", "Hello."]
    assert _stale(script, recording) is None


def test_a_changed_skill_result_is_named(monkeypatch):
    recording = _record()
    monkeypatch.setattr(skills, "_peak", lambda material_id, temperature: 900.0)

    assert _stale(_script(), recording) == "call 3 sends another message 3 (tool) than the recorded call"


def test_a_changed_tool_is_named(monkeypatch):
    recording = _record()
    thermal = SKILLS["analyze_thermal"]
    capability = replace(thermal.capability, description="Steady-state thermal analysis.")
    monkeypatch.setitem(SKILLS, "analyze_thermal", replace(thermal, capability=capability))

    # The title is call 1 and offers no tool.
    assert _stale(_script(), recording) == "call 2 differs from the recorded call in its tools"


def test_a_changed_system_prompt_is_named(monkeypatch):
    recording = _record()
    prompt = agent_loop._system_prompt
    monkeypatch.setattr(agent_loop, "_system_prompt", lambda *args: prompt(*args) + "\nBe brief.")

    assert _stale(_script(), recording) == "call 2 sends another message 0 (system) than the recorded call"


def test_a_changed_template_is_named(monkeypatch, tmp_path):
    recording = _workflow_record()
    monkeypatch.setattr(record, "WORKFLOWS", tmp_path)
    (tmp_path / "peak.yaml").write_text(yaml.safe_dump(_template()), encoding="utf-8")

    # The first call that differs, not the turn that ends another way because of it.
    assert _stale(_workflow_script(), recording) == "call 2 differs from the recorded call in its tools"

    (tmp_path / "peak.yaml").write_text(yaml.safe_dump(_template(steps=[])), encoding="utf-8")
    # A template that does not compile fails a new recording too, so it is raised as itself.
    with pytest.raises(ScriptError) as error:
        _stale(_workflow_script(), recording)
    assert not isinstance(error.value, TurnError) and str(error.value).startswith(f"{tmp_path}: ")


def test_a_script_with_other_turns_gives_another_conversation():
    recording = _record()
    turns = SCRIPT["turns"]

    assert _stale(_script(rows=4), recording) == "call 3 sends another message 3 (tool) than the recorded call"
    assert _stale(_script(turns=["Hello.", *turns[1:]]), recording) == (
        "call 1 sends another message 0 (user) than the recorded call"
    )
    assert _stale(_script(turns=turns[:-1], probes=[], follow_ups=[]), recording) == (
        "the conversation now takes 8 model calls, the recording has 9"
    )
    assert _stale(_script(turns=[*turns, "And TZM?"]), recording) == (
        "the conversation now goes another way: pilot, turn 9: ended with error, not answer or completed: "
        "Error processing request: the recording holds no further reply"
    )


class Untitled(Model):
    """A model whose provider refuses the title of a conversation."""

    async def chat(
        self, messages: Any, model: Any = None, trace_tags: Any = None, *, tools: Any = None, **kwargs: Any
    ) -> ChatResponse:
        if not tools:
            raise RuntimeError("the provider is down")
        return await super().chat(messages, model, trace_tags, tools=tools, **kwargs)


def test_a_call_that_failed_when_it_was_recorded_fails_again():
    script = _script(turns=["Hello."], probes=[], follow_ups=[])
    recording = asyncio.run(record.record(script, Untitled([reply("Hello.")])))
    assert [call.error for call in recording.calls] == ["RuntimeError: the provider is down", None]

    again = asyncio.run(record.record(script, record._Recorded(recording)))

    assert again.calls[0].error.endswith("the provider is down") and again.calls[1].error is None
    assert again.calls[1].text == "Hello."
    assert _stale(script, recording) is None


SENT = RecordedCall(
    alias="medium",
    messages=[{"role": "system", "content": "Be exact."}, {"role": "user", "content": "Hello."}],
    tools=[{"type": "function", "function": {"name": "analyze_thermal"}}],
    tool_choice="auto",
    kwargs={"max_tokens": 4096},
    text="Hello.",
)


@pytest.mark.parametrize(
    ("change", "difference"),
    [
        ({}, None),
        # What came back is not what a call sends.
        ({"text": "Good morning.", "usage": {"prompt_tokens": 9}, "provider_model": "fake-2", "seconds": 2.0}, None),
        ({"alias": "large"}, "call 4 differs from the recorded call in its alias"),
        ({"tools": []}, "call 4 differs from the recorded call in its tools"),
        ({"tool_choice": "required"}, "call 4 differs from the recorded call in its tool choice"),
        ({"kwargs": {"max_tokens": 8192}}, "call 4 differs from the recorded call in its settings"),
        ({"messages": SENT.messages[:1]}, "call 4 sends 1 messages, the recorded call 2"),
        (
            {"messages": [SENT.messages[0], {"role": "user", "content": "Hello!"}]},
            "call 4 sends another message 1 (user) than the recorded call",
        ),
    ],
    ids=["the same", "another reply", "alias", "tools", "tool choice", "settings", "fewer messages", "a message"],
)
def test_a_call_is_compared_by_what_it_sends(change, difference):
    assert record._difference(4, SENT, replace(SENT, **change)) == difference


# --- the command ---------------------------------------------------------------------


@pytest.fixture
def command(monkeypatch, tmp_path):
    """``main`` with a model in place of the profile's, in a directory of its own."""
    model = Model(_steps())
    monkeypatch.setattr(runtime, "create_llm", lambda: model)
    monkeypatch.setattr(record, "RECORDINGS", tmp_path / "evals" / "recordings")
    path = tmp_path / "pilot.yaml"

    def run(*args: str, script: Optional[Dict[str, Any]] = SCRIPT, text: Optional[str] = None) -> int:
        if text is not None:
            path.write_text(text, encoding="utf-8")
        elif script is not None:
            path.write_text(yaml.safe_dump(script), encoding="utf-8")
        return record.main([str(path), *args])

    run.model = model
    run.script = path
    run.out = tmp_path / "evals" / "recordings" / "pilot.json.gz"
    return run


def test_the_command_records_saves_and_checks(command, capsys):
    assert command() == 0

    assert capsys.readouterr().out == f"{command.out}: 8 loop calls; 2 probes and 2 follow-ups bound\n"
    recording = Recording.load(command.out)
    assert recording.metadata == {"script": _script().digest}
    assert [call.alias for call in recording.calls] == ["small", *["medium"] * 8]
    # One client for the whole conversation, closed when it is over.
    assert (command.model.opened, command.model.closed) == (1, 1)


def test_the_command_records_and_checks_a_conversation_with_templates(command, capsys):
    command.model.steps = _workflow_steps()

    assert command(script=WORKFLOW_SCRIPT) == 0

    bound = f"{command.out}: 6 loop calls; 4 probes and 2 follow-ups bound\n"
    assert capsys.readouterr().out == bound
    assert Recording.load(command.out).metadata == {"script": _workflow_script().digest}
    assert command("--check", script=None) == 0
    assert capsys.readouterr().out == bound
    # The same turns without the templates are another conversation.
    assert command("--check", script={**WORKFLOW_SCRIPT, "workflows": False}) == 1
    assert "the recording is of other turns than the script's" in capsys.readouterr().err


def test_recording_again_replaces_the_recording(command, capsys):
    assert command() == 0
    first = Recording.load(command.out)
    command.model.steps = [*_steps()[:-1], reply("Three results.")]

    assert command() == 0

    again = Recording.load(command.out)
    assert first.calls[-1].text == "One thermal, one corrosion and one radiation result."
    assert again.calls[-1].text == "Three results."
    assert capsys.readouterr().out.count("8 loop calls") == 2


def test_the_command_writes_where_it_is_told(command, tmp_path, capsys):
    out = tmp_path / "elsewhere" / "run.json"

    assert command("--out", str(out)) == 0

    assert capsys.readouterr().out.startswith(f"{out}: 8 loop calls")
    assert json.loads(out.read_text(encoding="utf-8"))["name"] == "pilot"
    assert not command.out.exists()


def test_check_reads_the_recording_and_calls_no_model(command, monkeypatch, capsys):
    assert command() == 0
    recorded = capsys.readouterr().out
    saved = command.out.read_bytes()

    def no_model() -> Any:
        raise AssertionError("--check must not create a client")

    monkeypatch.setattr(runtime, "create_llm", no_model)
    monkeypatch.setattr(Recording, "save", lambda self, path: pytest.fail("--check must not save"))

    assert command("--check") == 0
    assert capsys.readouterr().out == recorded
    assert command.out.read_bytes() == saved
    assert (command.model.opened, command.model.closed) == (1, 1)


def test_check_fails_when_the_script_has_other_turns(command, capsys):
    assert command() == 0
    capsys.readouterr()

    assert command("--check", script={**SCRIPT, "rows": 4}) == 1

    captured = capsys.readouterr()
    assert captured.out == ""
    assert (
        captured.err == f"{command.script}: pilot: the recording is of other turns than the script's; record it again\n"
    )


def test_check_fails_without_a_recording(command, capsys):
    assert command("--check") == 1

    captured = capsys.readouterr()
    assert captured.out == "" and captured.err.startswith(f"{command.script}: ")
    assert "No such file or directory" in captured.err and "pilot.json.gz" in captured.err
    assert command.model.opened == 0


@pytest.mark.parametrize(
    ("text", "problem"),
    [
        ("turns: [", "while parsing a flow"),
        ("turns: []\n", "pilot: a script needs a list of turns"),
        # Unquoted, YAML reads it as a date: a one-line message, not a traceback.
        ("turns:\n  - answers: {start_date: 2026-01-01}\n", "pilot, turn 1: the answers of a form are plain JSON"),
        (None, "No such file or directory"),
    ],
    ids=["not yaml", "no turns", "a date in a form", "no file"],
)
def test_a_script_that_cannot_be_read_is_reported(command, capsys, text, problem):
    assert command(script=None, text=text) == 1

    captured = capsys.readouterr()
    assert captured.out == "" and captured.err.startswith(f"{command.script}: ") and problem in captured.err
    assert command.model.opened == 0 and not command.out.exists()


def test_a_conversation_that_goes_another_way_is_not_saved(command, capsys):
    command.model.steps[2] = reply("No.")

    assert command() == 1

    assert capsys.readouterr().err == f"{command.script}: pilot, turn 2: ended with answer, not plan_ready: No.\n"
    assert not command.out.exists()
    assert (command.model.opened, command.model.closed) == (1, 1)


def test_a_recording_is_saved_before_its_probes_are_checked(command, capsys):
    lost = {**SCRIPT["probes"][0], "source": {"tool": "run_temperature_sweep", "result": "summary"}}

    assert command(script={**SCRIPT, "probes": [lost]}) == 1

    assert "Probe 'peak': the transcript has 0 calls of 'run_temperature_sweep'" in capsys.readouterr().err
    assert command.out.exists()
    # The probe is corrected in the script; the conversation is not recorded again.
    assert command("--check") == 0
    assert capsys.readouterr().out == f"{command.out}: 8 loop calls; 2 probes and 2 follow-ups bound\n"
    assert command.model.opened == 1


def test_check_fails_when_the_code_gives_another_conversation_now(command, monkeypatch, capsys):
    assert command() == 0
    bound = capsys.readouterr().out
    monkeypatch.setattr(skills, "_peak", lambda material_id, temperature: 900.0)

    assert command("--check") == 1

    captured = capsys.readouterr()
    # The script still binds to the recording, which holds the results it was made with.
    assert captured.out == bound
    assert captured.err == (
        f"{command.script}: the recording is not what the script gives now; record it again: "
        "call 3 sends another message 3 (tool) than the recorded call\n"
    )
    assert command.model.opened == 1


def test_a_recording_made_a_moment_ago_is_not_run_again(command, monkeypatch):
    monkeypatch.setattr(record, "stale", lambda *args: pytest.fail("a new recording is the current code's"))

    assert command() == 0
