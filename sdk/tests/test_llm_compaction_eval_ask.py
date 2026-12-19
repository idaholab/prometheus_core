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

"""The compaction evaluation kit's probe calls and follow-up calls (spec 016)."""

from __future__ import annotations

import copy
import json

import pytest

from prometheus_api.llm_client import ChatResponse, LLMProviderError, ToolCall
from prometheus_api.llm_client.compaction_eval import (
    CORRECT,
    FABRICATED,
    MISSING,
    NO_CALL,
    PROBE_BATCH,
    PROBE_INSTRUCTIONS,
    UNANSWERED,
    WRONG,
    WRONG_ARGUMENTS,
    WRONG_TOOL,
    Answers,
    Fact,
    FollowUp,
    Probe,
    ProbeError,
    ask,
    follow_up_call,
    grade_call,
    parse_answers,
    probe_message,
)

TOOLS = [{"type": "function", "function": {"name": "thermal", "parameters": {"type": "object"}}}]
CALL = {
    "id": "c1",
    "type": "function",
    "function": {"name": "thermal", "arguments": '{"material": "SS316", "temperature_c": 550}'},
}
RESULT = {"status": "completed", "artifacts": [{"artifact_id": "art-12"}], "peak_k": 612.5}
CONTEXT = [
    {"role": "system", "content": "You are an engineering assistant."},
    {"role": "user", "content": "Run the thermal analysis for SS316 at 550 °C."},
    {"role": "assistant", "content": None, "tool_calls": [CALL]},
    {"role": "tool", "tool_call_id": "c1", "content": json.dumps(RESULT)},
    {"role": "assistant", "content": "SS316 peaks at 612.5 K."},
]


def _fact(probe_id: str, *expected: str, kind: str = "text", **fields) -> Fact:
    """A fact with a given answer key; without one, something never stated."""
    probe = Probe(
        id=probe_id,
        category="result_value",
        question=f"What is {probe_id}?",
        kind=kind,
        expected=expected,
        source={"index": 0} if expected else None,
        **fields,
    )
    return Fact(probe, expected, 0 if expected else None)


PEAK = _fact("peak", "612.5", kind="number", unit=("K",))
ALLOY = _fact("alloy", "SS316")
MESHER = _fact("mesher")


def _reply(text: str = "", *calls: tuple[str, dict]) -> ChatResponse:
    tool_calls = tuple(ToolCall(id=f"n{i}", name=n, arguments=a) for i, (n, a) in enumerate(calls))
    return ChatResponse(
        text=text,
        model_alias="large",
        provider_model=None,
        usage=None,
        raw=None,
        tool_calls=tool_calls,
    )


class FakeLLM:
    """Stands in for ``AsyncLLMClient``: scripted replies, and every call kept."""

    def __init__(self, *replies: ChatResponse | str | Exception) -> None:
        self.replies = list(replies)
        self.calls: list[dict] = []

    async def chat(self, messages, **kwargs):
        self.calls.append({"messages": messages, **kwargs})
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return _reply(reply) if isinstance(reply, str) else reply


# --- probe_message and parse_answers ---------------------------------------------------


def test_the_probe_message_lists_the_questions_by_id_after_the_instructions():
    """REQ-016-28."""
    message = probe_message([PEAK, ALLOY])

    assert message == {
        "role": "user",
        "content": f"{PROBE_INSTRUCTIONS}\n\nQuestions:\n- peak: What is peak?\n- alloy: What is alloy?",
    }
    assert PROBE_INSTRUCTIONS.startswith("[EVALUATION] Stop working on the task.")
    for phrase in ("without calling tools", "one JSON object", "null when", "Do not guess"):
        assert phrase in PROBE_INSTRUCTIONS


@pytest.mark.parametrize(
    ("text", "answers"),
    [
        ('{"peak": "612.5 K", "mesher": null}', {"peak": "612.5 K", "mesher": None}),
        ('```json\n{"peak": "612.5 K"}\n```', {"peak": "612.5 K"}),
        ('Here are the answers:\n{"peak": "612.5 K"}\nLet me know.', {"peak": "612.5 K"}),
        ('<think>{"peak": "600 K"}? no.</think>{"peak": "612.5 K"}', {"peak": "612.5 K"}),
        ('The set {a, b} is not it. {"peak": 612.5}', {"peak": 612.5}),
        ('{"peak": {"value": 612.5, "unit": "K"}}', {"peak": {"value": 612.5, "unit": "K"}}),
        ('{"peak": "612.5 K"} {"peak": "655 K"}', {"peak": "612.5 K"}),
        ("{}", {}),
    ],
)
def test_the_first_json_object_of_a_reply_is_the_answers(text, answers):
    """REQ-016-28."""
    assert parse_answers(text) == answers


@pytest.mark.parametrize(
    "text",
    ["", "I cannot answer.", '{"peak": "612.5 K"', "{peak: 612.5}", "[1, 2]", "<think>{}</think>"],
)
def test_a_reply_without_a_json_object_has_no_answers(text):
    """REQ-016-28."""
    assert parse_answers(text) is None


# --- ask -------------------------------------------------------------------------------


async def test_the_probes_are_put_to_the_model_after_the_context_and_nothing_else():
    """REQ-016-29."""
    llm = FakeLLM('{"peak": "612.5 K", "alloy": "SS-316", "mesher": null}')
    context = copy.deepcopy(CONTEXT)

    answers = await ask(llm, [PEAK, ALLOY, MESHER], context, model="large")

    assert llm.calls == [
        {
            "messages": [*CONTEXT, probe_message([PEAK, ALLOY, MESHER])],
            "model": "large",
            "tools": None,
            "tool_choice": None,
        }
    ]
    assert context == CONTEXT and llm.calls[0]["messages"] is not context
    assert answers == Answers({"peak": "612.5 K", "alloy": "SS-316", "mesher": None}, (), ())
    assert [answers.verdict(fact) for fact in (PEAK, ALLOY, MESHER)] == [CORRECT, WRONG, CORRECT]


async def test_the_loops_tools_are_sent_but_may_not_be_called():
    """REQ-016-29: some providers refuse a list with tool calls and no tools."""
    llm = FakeLLM("{}", "{}", "{}")

    await ask(llm, [PEAK], CONTEXT, model="medium", tools=TOOLS, max_tokens=512, temperature=0)
    await ask(llm, [PEAK], CONTEXT, model="medium", tools=[])
    await ask(llm, [PEAK], tuple(CONTEXT), model="medium")

    assert {key: llm.calls[0][key] for key in ("model", "tools", "tool_choice")} == {
        "model": "medium",
        "tools": TOOLS,
        "tool_choice": "none",
    }
    assert (llm.calls[0]["max_tokens"], llm.calls[0]["temperature"]) == (512, 0)
    assert (llm.calls[1]["tools"], llm.calls[1]["tool_choice"]) == (None, None)
    assert isinstance(llm.calls[2]["messages"], list) and set(llm.calls[1]) == set(llm.calls[2])


async def test_the_questions_go_in_batches_of_ten():
    """REQ-016-29."""
    facts = [_fact(f"p{n}", str(n), kind="number") for n in range(25)]
    llm = FakeLLM(*(json.dumps({f"p{n}": n for n in range(25)}),) * 3)

    answers = await ask(llm, facts, CONTEXT, model="large")

    assert PROBE_BATCH == 10
    assert [call["messages"][-1] for call in llm.calls] == [
        probe_message(facts[:10]),
        probe_message(facts[10:20]),
        probe_message(facts[20:]),
    ]
    assert all(call["messages"][:-1] == CONTEXT for call in llm.calls)
    assert answers.given == {f"p{n}": n for n in range(25)} and answers.unanswered == ()
    assert {answers.verdict(fact) for fact in facts} == {CORRECT}


async def test_an_answer_counts_only_for_the_batch_that_asked_it():
    """REQ-016-29."""
    llm = FakeLLM('{"peak": "612.5 K", "alloy": "X-750"}', '{"alloy": "SS316", "peak": "1 K"}')

    answers = await ask(llm, [PEAK, ALLOY], CONTEXT, model="large", batch_size=1)

    assert len(llm.calls) == 2
    assert answers.given == {"peak": "612.5 K", "alloy": "SS316"}


@pytest.mark.parametrize("size", [0, -1])
async def test_a_batch_holds_at_least_one_question(size):
    """REQ-016-29."""
    llm = FakeLLM()

    with pytest.raises(ValueError, match="batch_size must be at least 1"):
        await ask(llm, [PEAK], CONTEXT, model="large", batch_size=size)
    assert llm.calls == []


async def test_without_probes_no_call_is_made():
    """REQ-016-29."""
    llm = FakeLLM()

    assert await ask(llm, [], CONTEXT, model="large") == Answers({}, (), ())
    assert llm.calls == []


async def test_a_question_the_reply_leaves_out_is_unanswered_not_missing():
    """REQ-016-30: "not stated" is an answer; silence is not."""
    llm = FakeLLM('{"peak": null, "other": "x"}')

    answers = await ask(llm, [PEAK, ALLOY, MESHER], CONTEXT, model="large")

    assert answers == Answers({"peak": None}, ("alloy", "mesher"), ())
    assert [answers.verdict(fact) for fact in (PEAK, ALLOY, MESHER)] == [
        MISSING,
        UNANSWERED,
        UNANSWERED,
    ]
    assert UNANSWERED == "unanswered"


async def test_a_reply_that_cannot_be_read_leaves_its_batch_unanswered():
    """REQ-016-30."""
    llm = FakeLLM("I would rather continue the task.", '{"mesher": "gmsh"}')

    answers = await ask(llm, [PEAK, ALLOY, MESHER], CONTEXT, model="large", batch_size=2)

    assert answers == Answers(
        {"mesher": "gmsh"}, ("peak", "alloy"), ("The reply to a probe batch holds no JSON object",)
    )
    assert answers.verdict(MESHER) == FABRICATED


async def test_a_refused_batch_is_unanswered_and_the_next_one_is_still_asked():
    """REQ-016-30."""
    refused = LLMProviderError("prompt is too long", status_code=400, detail="too long")
    llm = FakeLLM(refused, '{"mesher": null}')

    answers = await ask(llm, [PEAK, ALLOY, MESHER], CONTEXT, model="large", batch_size=2)

    assert len(llm.calls) == 2
    assert answers == Answers(
        {"mesher": None}, ("peak", "alloy"), ("LLMProviderError: prompt is too long",)
    )


async def test_an_error_that_is_not_the_clients_stops_the_run():
    """REQ-016-30."""
    with pytest.raises(RuntimeError, match="bug in the fake"):
        await ask(FakeLLM(RuntimeError("bug in the fake")), [PEAK], CONTEXT, model="large")


# --- FollowUp, follow_up_call and grade_call -------------------------------------------

REDO = FollowUp(
    id="redo",
    message="Redo the SS316 run at 600 °C.",
    tool="thermal",
    arguments={"material": "SS316", "temperature_c": 600},
)


def test_a_follow_up_reads_its_source_arguments_from_the_transcript():
    """REQ-016-31."""
    source = {
        "tool": "thermal",
        "where": {"material": "SS316"},
        "result": "artifacts.0.artifact_id",
    }
    follow_up = FollowUp(
        id="plot",
        message="Plot the SS316 result.",
        tool="plot",
        arguments={
            "artifact_id": {"source": source},
            "peak": {"source": {"tool": "thermal", "result": "peak_k"}},
            "kind": "line",
            "options": {"source": 1, "grid": True},
        },
    )

    bound = follow_up.bound(CONTEXT)

    assert bound == FollowUp(
        id="plot",
        message="Plot the SS316 result.",
        tool="plot",
        arguments={
            "artifact_id": "art-12",
            "peak": "612.5",
            "kind": "line",
            "options": {"source": 1, "grid": True},
        },
    )
    assert follow_up.arguments["artifact_id"] == {"source": source}
    assert REDO.bound(CONTEXT) == REDO and FollowUp("f", "Go.", "thermal").arguments == {}


def test_a_source_the_transcript_does_not_hold_is_refused_by_argument():
    """REQ-016-31."""
    follow_up = FollowUp(
        id="plot",
        message="Plot it.",
        tool="plot",
        arguments={"artifact_id": {"source": {"tool": "corrosion", "result": "status"}}},
    )

    with pytest.raises(
        ProbeError, match=r"'plot\.artifact_id': the transcript has 0 calls of 'corrosion'"
    ):
        follow_up.bound(CONTEXT)


async def test_the_follow_up_is_the_next_user_turn_with_the_loops_tools():
    """REQ-016-32."""
    llm = FakeLLM(_reply("", ("thermal", {"material": "SS316"}), ("plot", {})))
    context = copy.deepcopy(CONTEXT)

    call = await follow_up_call(llm, REDO, context, model="medium", tools=TOOLS, max_tokens=256)

    assert llm.calls == [
        {
            "messages": [*CONTEXT, {"role": "user", "content": "Redo the SS316 run at 600 °C."}],
            "model": "medium",
            "tools": TOOLS,
            "tool_choice": "auto",
            "max_tokens": 256,
        }
    ]
    assert context == CONTEXT
    assert (call.name, call.arguments) == ("thermal", {"material": "SS316"})


async def test_a_text_reply_is_no_call_and_an_error_is_raised_as_it_is():
    """REQ-016-32."""
    refused = LLMProviderError("prompt is too long", status_code=400, detail="too long")
    llm = FakeLLM("Which temperature did you mean?", refused)

    assert await follow_up_call(llm, REDO, CONTEXT, model="medium", tools=TOOLS) is None
    with pytest.raises(LLMProviderError) as raised:
        await follow_up_call(llm, REDO, CONTEXT, model="medium", tools=TOOLS)
    assert raised.value is refused


def _call(name: str, **arguments) -> ToolCall:
    return ToolCall(id="n1", name=name, arguments=arguments)


@pytest.mark.parametrize(
    ("call", "verdict"),
    [
        (None, NO_CALL),
        (_call("corrosion", material="SS316", temperature_c=600), WRONG_TOOL),
        (_call("Thermal", material="SS316", temperature_c=600), WRONG_TOOL),
        (_call("thermal", material="SS316", temperature_c=600), CORRECT),
        (_call("thermal", material="SS316", temperature_c=600, mesh="fine"), CORRECT),
        (_call("thermal", material="ss316", temperature_c="600"), CORRECT),
        (_call("thermal", material=" SS316 ", temperature_c=600.0), CORRECT),
        (_call("thermal", material="SS316", temperature_c="600.0"), CORRECT),
        (_call("thermal", material="SS316", temperature_c="6e2"), CORRECT),
        (_call("thermal", material="SS316", temperature_c=550), WRONG_ARGUMENTS),
        (_call("thermal", material="SS316", temperature_c="600 C"), WRONG_ARGUMENTS),
        (_call("thermal", material="SS316", temperature_c=600.5), WRONG_ARGUMENTS),
        (_call("thermal", material="SS316", temperature_c=None), WRONG_ARGUMENTS),
        (_call("thermal", material="SS304", temperature_c=600), WRONG_ARGUMENTS),
        (_call("thermal", material="SS3160", temperature_c=600), WRONG_ARGUMENTS),
        (_call("thermal", material="SS316"), WRONG_ARGUMENTS),
        (_call("thermal", temperature_c=600), WRONG_ARGUMENTS),
        (_call("thermal"), WRONG_ARGUMENTS),
    ],
)
def test_a_call_is_graded_by_its_tool_and_the_arguments_the_follow_up_names(call, verdict):
    """REQ-016-33."""
    assert grade_call(REDO, call) == verdict


def test_the_verdicts_of_a_call_are_fixed_and_a_follow_up_without_arguments_takes_any():
    """REQ-016-33."""
    anything = FollowUp("f", "Run it again.", "thermal")

    assert (NO_CALL, WRONG_TOOL, WRONG_ARGUMENTS) == ("no_call", "wrong_tool", "wrong_arguments")
    assert grade_call(anything, _call("thermal")) == CORRECT
    assert grade_call(anything, _call("thermal", material="X-750")) == CORRECT
    assert grade_call(anything, _call("plot")) == WRONG_TOOL
    assert grade_call(anything, None) == NO_CALL


@pytest.mark.parametrize(
    ("expected", "actual", "same"),
    [
        ("Alloy 617", "alloy  617", True),
        ("Alloy 617", "Alloy617", False),
        ("art-12", "art-12", True),
        ("art-12", "ART-12", True),
        ("art-12", "art-123", False),
        (True, "true", True),
        (True, "True", True),
        (True, False, False),
        (None, "null", True),
        ("1,200", 1200, True),
        (0.3, 0.1 + 0.2, True),
        (0, 0.0, True),
        (0, 1e-6, False),
        (-40, 40, False),
        ("3.14.15", "3.14.15", True),
        ("3.14.15", "3.14", False),
        ([1, 2], [1.0, "2"], True),
        ([1, 2], [2, 1], False),
        ([1, 2], [1, 2, 3], False),
        ([1, 2], [1], False),
        ({"a": 1, "b": "X"}, {"b": "x", "a": "1"}, True),
        ({"a": 1}, {"a": 1, "b": 2}, False),
        ({"a": 1, "b": 2}, {"a": 1}, False),
        ({"a": [1, {"b": "C"}]}, {"a": [1, {"b": "c"}]}, True),
        ({"a": [1, {"b": "C"}]}, {"a": [1, {"b": "d"}]}, False),
        ({"a": 1}, '{"a": 1}', True),
        ({"a": 1}, [1], False),
        ([1], "1", False),
    ],
)
def test_argument_values_agree_as_numbers_or_as_text_in_any_case(expected, actual, same):
    """REQ-016-33."""
    follow_up = FollowUp("f", "Go.", "thermal", {"value": expected})

    assert grade_call(follow_up, _call("thermal", value=actual)) == (
        CORRECT if same else WRONG_ARGUMENTS
    )


def test_a_follow_up_that_was_not_bound_cannot_be_graded():
    """REQ-016-33."""
    follow_up = FollowUp(
        "plot", "Plot it.", "plot", {"kind": "line", "artifact_id": {"source": {"tool": "thermal"}}}
    )

    for call in (_call("plot", kind="line", artifact_id="art-12"), None):
        with pytest.raises(
            ProbeError, match="'plot': bind it to the transcript first; still a source: artifact_id"
        ):
            grade_call(follow_up, call)
