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
import json
from typing import Any, Callable, Dict, List, Optional

import pytest
import yaml

import runtime_stub  # noqa: F401  (installs prometheus_api.agent stubs)

from prometheus_api.llm_client import ChatResponse, parse_finish_reason, parse_tool_calls
from prometheus_api.llm_client.compaction_eval import ProbeError, RecordedCall, Recording

import conversation_store
from evals import record
from evals.record import Script, ScriptError, Turn
from evals.skills import SKILLS
from orchestrator import agent_loop, runtime, task_tracking
from test_agent_loop import reply, tool_call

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


def _script(**changes: Any) -> Script:
    return Script.from_dict("pilot", {**copy.deepcopy(SCRIPT), **changes})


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
    own, Valkey and the workflow library. Returns the names of those it did reach."""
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
    monkeypatch.setattr(agent_loop, "get_workflow_registry", forbidden("workflow library"))
    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", True)
    return reached


# --- the script format ---------------------------------------------------------------


def test_a_turn_is_something_the_user_says_approves_rejects_or_fills_in():
    script = _script()

    assert script.name == "pilot" and script.rows == 3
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
    ],
)
def test_a_malformed_turn_is_refused_with_its_number(turn, problem):
    with pytest.raises(ScriptError) as error:
        _script(turns=["Hello.", turn])

    assert str(error.value).startswith("pilot, turn 2: ") and problem in str(error.value)


@pytest.mark.parametrize(
    ("data", "problem"),
    [
        (["Hello."], "pilot: a script is a mapping with some of: rows, turns, probes, follow_ups"),
        ({"turns": ["Hello."], "probe": []}, "pilot: a script is a mapping with some of"),
        ({}, "pilot: a script needs a list of turns"),
        ({"turns": []}, "pilot: a script needs a list of turns"),
        ({"turns": "Hello."}, "pilot: a script needs a list of turns"),
        ({"turns": ["Hello."], "rows": 0}, "pilot: rows is a number of table rows, not 0"),
        ({"turns": ["Hello."], "rows": True}, "pilot: rows is a number of table rows, not True"),
        ({"turns": ["Hello."], "rows": "60"}, "pilot: rows is a number of table rows, not '60'"),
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
    (runtime, "ENABLE_WORKFLOW_LIBRARY"),
]


def _surroundings() -> List[Any]:
    return [getattr(module, name) for module, name in REPLACED]


def test_the_loops_surroundings_are_replaced_only_while_it_records(monkeypatch):
    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", True)
    before = _surroundings()
    during: List[Any] = []

    def look(messages: Any) -> Any:
        during.extend(_surroundings())
        return reply("Done.")

    _record(_script(turns=["Hello."], probes=[], follow_ups=[]), [look])

    assert len(during) == len(before) == 8
    assert all(inside is not original for inside, original in zip(during, before))
    assert all(after is original for after, original in zip(_surroundings(), before))


def test_the_loops_surroundings_are_put_back_when_a_recording_stops():
    before = _surroundings()

    with pytest.raises(ScriptError):
        _record(_script(turns=[{"say": "Hello.", "expect": "plan_ready"}]), [reply("No.")])

    assert all(after is original for after, original in zip(_surroundings(), before))
    assert agent_loop.MAX_TRANSCRIPT_MESSAGES == 80


def test_a_turn_that_ends_another_way_stops_the_recording():
    steps = [reply(calls=[tool_call("analyze_thermal", THERMAL, "c1")]), reply("The peak is 898.9 K."), reply("No.")]

    with pytest.raises(ScriptError) as error:
        _record(steps=steps)

    assert str(error.value) == "pilot, turn 2: ended with answer, not plan_ready: No."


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
        (None, "No such file or directory"),
    ],
    ids=["not yaml", "no turns", "no file"],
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
