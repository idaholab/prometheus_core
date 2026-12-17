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

"""The compaction evaluation kit's strategies and call-by-call replay (spec 016)."""

from __future__ import annotations

import json

import pytest

from prometheus_api.llm_client import (
    ChatResponse,
    Compactor,
    ContextBudget,
    LLMProviderError,
    is_summary_message,
)
from prometheus_api.llm_client.compaction_eval import (
    BLANK_SUMMARY,
    COMPACT,
    DROPPED,
    FULL,
    KEPT,
    STRATEGIES,
    STUBBED,
    STUBS,
    SUMMARISED,
    TAIL_ONLY,
    TODAY,
    BlankSummariser,
    RecordedCall,
    Recording,
    Step,
    newest_that_fit,
    replay,
)

SYSTEM = {"role": "system", "content": "You are an engineering assistant."}
TASK = {"role": "user", "content": "Screen the alloys."}
TOOLS = [{"type": "function", "function": {"name": "thermal", "parameters": {"type": "object"}}}]
# threshold 1,400, hard limit 1,800, at four characters per token. The tail is 589 tokens:
# half of what SYSTEM, TASK and TOOLS (46) and a summary (175) leave under the threshold.
BUDGET = ContextBudget(window=2_000, reserve_output=0)
UNKNOWN = ContextBudget(window=None)


def _turn(n: int, note: int, result: int) -> list[dict]:
    """Step *n* of the loop: a ``thermal`` call with about *note* characters of text, and its result."""
    call = {
        "id": f"c{n}",
        "type": "function",
        "function": {"name": "thermal", "arguments": json.dumps({"run": n})},
    }
    text = f"note {n} " * (note // 8) or None
    return [
        {"role": "assistant", "content": text, "tool_calls": [call]},
        {
            "role": "tool",
            "tool_call_id": f"c{n}",
            "content": f"Run {n}: peak {600 + n} K\n" + "x" * result,
        },
    ]


def _loop(*sizes: tuple[int, int]) -> list[RecordedCall]:
    """A loop with one tool call per (note, result) size, and a closing answer."""
    calls, messages = [], [SYSTEM, TASK]
    for n, (note, result) in enumerate(sizes, 1):
        reply = [{"id": f"c{n}", "name": "thermal", "arguments": {"run": n}}]
        calls.append(
            RecordedCall(alias="large", messages=list(messages), tools=TOOLS, tool_calls=reply)
        )
        messages += _turn(n, note, result)
    calls.append(RecordedCall(alias="large", messages=list(messages), tools=TOOLS, text="Done."))
    return calls


def _calls(turns: int = 8, *, note: int = 0, result: int = 1_200) -> list[RecordedCall]:
    """A loop of *turns* equal tool calls: ``turns + 1`` recorded calls."""
    return _loop(*[(note, result)] * turns)


# Stubs alone keep RESULTS under the threshold; NOTES needs summaries.
RESULTS = _calls()
NOTES = _calls(note=1_200, result=400)
ANSWER = {"role": "assistant", "content": "Done."}


class Summariser:
    """Stands in for the summariser's ``AsyncLLMClient``: numbered summaries, or errors."""

    def __init__(self, *replies: str | Exception) -> None:
        self.replies = list(replies)
        self.requests: list[str] = []

    async def chat(self, messages, model=None, **kwargs):
        self.requests.append(messages[-1]["content"])
        reply = self.replies.pop(0) if self.replies else f"## Goal\nSummary {len(self.requests)}."
        if isinstance(reply, Exception):
            raise reply
        return ChatResponse(
            text=reply, model_alias=model, provider_model=None, usage=None, raw=None
        )


def _is_task(index: int, message: dict) -> bool:
    return message is TASK


def _compactor(llm: Summariser | BlankSummariser | None = None, **options) -> Compactor:
    return Compactor(llm or Summariser(), model="large", pinned=_is_task, **options)


def _events(result) -> list[str | None]:
    return [step.event for step in result.steps]


# --- RecordedCall.after, newest_that_fit, BlankSummariser ------------------------------


def test_after_is_the_list_once_the_call_has_returned():
    """REQ-016-09."""
    plain = RecordedCall(alias="large", messages=[SYSTEM, TASK], text="Done.")
    calling = RESULTS[0]
    silent = RecordedCall(alias="large", messages=[SYSTEM, TASK])

    assert plain.after() == [SYSTEM, TASK, ANSWER]
    assert calling.after() == [SYSTEM, TASK] and calling.after() is not calling.messages
    assert silent.after() == [SYSTEM, TASK] and silent.after() is not silent.messages
    assert Recording(calls=RESULTS).transcript() == RESULTS[-1].after()


def test_a_loop_that_only_cuts_to_the_window_keeps_the_task_and_the_newest_groups():
    """REQ-016-22."""
    messages = RESULTS[-1].messages  # 2,764 tokens with the tools, about 340 per turn

    assert newest_that_fit(messages, BUDGET, TOOLS) == [0, 1, *range(8, 18)]
    assert newest_that_fit(messages, BUDGET) == [0, 1, *range(8, 18)]
    assert newest_that_fit(messages, ContextBudget(window=800, reserve_output=0), TOOLS) == [
        0,
        1,
        14,
        15,
        16,
        17,
    ]
    assert newest_that_fit(messages, ContextBudget(window=20_000, reserve_output=0)) == list(
        range(18)
    )
    assert newest_that_fit(messages, UNKNOWN, TOOLS) == list(range(18))
    assert newest_that_fit([], BUDGET) == []


def test_the_cut_counts_the_tools_and_the_reserve_and_never_splits_a_group():
    """REQ-016-22."""
    messages = RESULTS[-1].messages
    bulky = [{"type": "function", "function": {"name": "thermal", "description": "d" * 1_400}}]

    assert newest_that_fit(messages, BUDGET, bulky) == [0, 1, *range(10, 18)]
    assert newest_that_fit(messages, ContextBudget(window=2_000, reserve_output=400), TOOLS) == [
        0,
        1,
        *range(10, 18),
    ]


def test_the_cut_always_keeps_the_newest_group_and_only_the_first_user_message_as_the_task():
    """REQ-016-22."""
    later = {"role": "user", "content": "And now the welds."}
    messages = [SYSTEM, TASK, *_turn(1, 0, 1_200), later, *_turn(2, 0, 9_000)]
    tiny = ContextBudget(window=300, reserve_output=0)

    assert newest_that_fit(messages, tiny) == [0, 1, 5, 6]
    assert newest_that_fit(messages[:5], tiny) == [0, 1, 4]
    assert newest_that_fit([SYSTEM, *_turn(1, 0, 1_200), *_turn(2, 0, 1_200)], tiny) == [0, 3, 4]


def test_the_cut_fills_the_window_exactly_and_stops_at_the_first_group_that_does_not_fit():
    """REQ-016-22."""
    messages = RESULTS[-1].messages
    exact = sum(BUDGET.estimate(messages[i : i + 2]) for i in range(2, 18, 2))
    exact += BUDGET.estimate(messages[:2], tools=TOOLS)
    assert exact == 2_766

    assert newest_that_fit(messages, ContextBudget(window=2_766, reserve_output=0), TOOLS) == list(
        range(18)
    )
    assert newest_that_fit(messages, ContextBudget(window=2_765, reserve_output=0), TOOLS) == [
        0,
        1,
        *range(4, 18),
    ]
    # The small first turn would fit, but a loop that cuts does not reach behind the large one.
    mixed = [SYSTEM, TASK, *_turn(1, 0, 40), *_turn(2, 0, 4_000), *_turn(3, 0, 40)]
    assert newest_that_fit(mixed, ContextBudget(window=400, reserve_output=0)) == [0, 1, 6, 7]


def test_a_task_in_the_middle_of_the_list_is_counted_once():
    """REQ-016-22."""
    task = {"role": "user", "content": "Screen the alloys. " + "detail " * 400}
    messages = [SYSTEM, *_turn(1, 0, 400), task, *_turn(2, 0, 400)]

    assert BUDGET.estimate([task]) == 710
    assert newest_that_fit(messages, ContextBudget(window=1_004, reserve_output=0)) == list(
        range(6)
    )
    assert newest_that_fit(messages, ContextBudget(window=1_003, reserve_output=0)) == [0, 3, 4, 5]


async def test_the_blank_summariser_answers_every_call_with_a_summary_that_says_nothing():
    """REQ-016-26."""
    reply = await BlankSummariser().chat([SYSTEM, TASK], model="small", tools=None)

    assert (reply.text, reply.model_alias) == (BLANK_SUMMARY, "small")
    assert (reply.tool_calls, reply.finish_reason, reply.usage) == ((), None, None)
    assert (await BlankSummariser().chat([TASK])).model_alias == "default"
    assert BLANK_SUMMARY == "## Goal\nNot recorded."


# --- replay: what it refuses -----------------------------------------------------------


async def test_the_strategies_are_fixed_and_an_unknown_one_is_refused():
    """REQ-016-23."""
    assert STRATEGIES == ("full", "today", "stubs", "compact", "tail-only")
    assert (FULL, TODAY, STUBS, COMPACT, TAIL_ONLY) == STRATEGIES
    assert (KEPT, STUBBED, SUMMARISED, DROPPED) == ("kept", "stubbed", "summarised", "dropped")

    with pytest.raises(ValueError, match="Unknown strategy 'summary'; one of: full, today"):
        await replay(RESULTS, "summary", budget=BUDGET, compactor=_compactor())


@pytest.mark.parametrize("strategy", [STUBS, COMPACT, TAIL_ONLY])
async def test_a_condensing_strategy_needs_the_loops_compactor(strategy):
    """REQ-016-23."""
    with pytest.raises(ValueError, match=f"The {strategy} strategy needs the loop's compactor"):
        await replay(RESULTS, strategy, budget=BUDGET)


async def test_calls_that_are_not_one_growing_list_are_refused():
    """REQ-016-23."""
    other = RecordedCall(alias="large", messages=[SYSTEM, ANSWER, TASK], tools=TOOLS, text="ok")
    summary = {
        "role": "user",
        "content": "[CONTEXT SUMMARY — reference only. Earlier turns were condensed. Your tools remain fully active.]\n\nx",
    }
    assert is_summary_message(summary)

    with pytest.raises(ValueError, match="Nothing to replay: no calls"):
        await replay([], FULL, budget=BUDGET)
    for calls in ([RESULTS[0], other], [RESULTS[3], RESULTS[2]], [*RESULTS[:3], other]):
        with pytest.raises(ValueError, match="do not continue one message list"):
            await replay(calls, FULL, budget=BUDGET)
    with pytest.raises(ValueError, match="hold a summary message"):
        await replay([RecordedCall(alias="large", messages=[SYSTEM, summary])], FULL, budget=BUDGET)


# --- replay: full and today ------------------------------------------------------------


async def test_full_sends_every_message_as_recorded_and_never_compacts():
    """REQ-016-24."""
    llm = Summariser()

    result = await replay(NOTES, FULL, budget=BUDGET, compactor=_compactor(llm))

    assert result.strategy == "full" and llm.requests == []
    assert result.transcript == [*NOTES[-1].messages, ANSWER] == result.context
    assert result.context is not result.transcript
    assert all(sent is recorded for sent, recorded in zip(result.context, result.transcript))
    assert result.origins == list(range(19))
    assert len(result.steps) == len(NOTES) + 1 == 10
    assert result.steps[0] == Step(46, 46, None) and result.steps[-1] == Step(3_271, 3_271, None)
    assert all(step.tokens_sent == step.tokens_full and step.event is None for step in result.steps)
    assert [step.tokens_full for step in result.steps] == sorted(
        step.tokens_full for step in result.steps
    )
    assert (result.stubbed, result.summaries, result.records, result.failures) == (
        frozenset(),
        {},
        [],
        [],
    )
    assert {result.fate(index) for index in range(19)} == {KEPT}


async def test_the_sizes_are_the_budgets_estimates_with_the_calls_tools():
    """REQ-016-24."""
    bare = [RecordedCall(alias="large", messages=call.messages, text=call.text) for call in RESULTS]

    with_tools = await replay(RESULTS, FULL, budget=BUDGET)
    without = await replay(bare, FULL, budget=BUDGET)

    assert (
        with_tools.steps[3].tokens_full
        == BUDGET.estimate(RESULTS[3].messages, tools=TOOLS)
        == 1_065
    )
    assert without.steps[3].tokens_full == BUDGET.estimate(RESULTS[3].messages) == 1_043


async def test_today_sends_what_a_loop_without_compaction_keeps():
    """REQ-016-24."""
    llm = Summariser()

    result = await replay(RESULTS, TODAY, budget=BUDGET, compactor=_compactor(llm))

    assert llm.requests == [] and result.strategy == "today"
    assert result.origins == [0, 1, *range(8, 19)]
    assert result.context == [SYSTEM, TASK, *RESULTS[-1].messages[8:], ANSWER]
    assert [(step.tokens_full, step.tokens_sent) for step in result.steps[4:]] == [
        (1_405, 1_405),
        (1_745, 1_745),
        (2_084, 1_745),
        (2_424, 1_745),
        (2_764, 1_745),
        (2_771, 1_752),
    ]
    assert [result.fate(index) for index in (1, 2, 7, 8, 18)] == [
        KEPT,
        DROPPED,
        DROPPED,
        KEPT,
        KEPT,
    ]
    assert (result.stubbed, result.summaries, result.records) == (frozenset(), {}, [])


async def test_today_takes_the_loops_own_rule():
    """REQ-016-24: the orchestrator trims by message count, not by tokens."""
    seen = []

    def newest_six(messages, budget, tools):
        seen.append((len(messages), budget, tools))
        return [
            index for index in range(len(messages) - 1, -1, -1) if index >= len(messages) - 6
        ] * 2

    result = await replay(RESULTS[-2:], TODAY, budget=UNKNOWN, today=newest_six)

    assert seen == [(16, UNKNOWN, TOOLS), (18, UNKNOWN, TOOLS), (19, UNKNOWN, TOOLS)]
    assert result.origins == [13, 14, 15, 16, 17, 18]
    assert result.context == result.transcript[13:]


# --- replay: stubs ---------------------------------------------------------------------


async def test_stubs_replace_the_old_tool_results_before_each_call_over_the_threshold():
    """REQ-016-25."""
    llm = Summariser()

    result = await replay(RESULTS, STUBS, budget=BUDGET, compactor=_compactor(llm))

    assert llm.requests == [] and result.strategy == "stubs"
    # One 340-token turn fits the tail, so the first three results are stubbed at once.
    assert _events(result) == [None, None, None, None, "stubs", None, None, "stubs", None, None]
    assert [(step.tokens_full, step.tokens_sent) for step in result.steps[3:8]] == [
        (1_065, 1_065),
        (1_405, 512),
        (1_745, 851),
        (2_084, 1_191),
        (2_424, 638),
    ]
    assert result.origins == list(range(19))
    assert result.stubbed == {3, 5, 7, 9, 11, 13}
    assert result.context[3] == {**result.transcript[3], "content": "[thermal] Run 1: peak 601 K"}
    assert [result.context[index] is result.transcript[index] for index in (2, 3, 13, 14, 15)] == [
        True,
        False,
        False,
        True,
        True,
    ]
    assert [result.fate(index) for index in (2, 3, 13, 15)] == [KEPT, STUBBED, STUBBED, KEPT]
    assert [(r.generation, r.based_on, r.summary, r.covered) for r in result.records] == [
        (1, 0, None, ()),
        (2, 1, None, ()),
    ]
    assert [sorted(record.stubs) for record in result.records] == [[3, 5, 7], [9, 11, 13]]
    assert [(r.tokens_before, r.tokens_after) for r in result.records] == [
        (1_405, 512),
        (1_531, 638),
    ]
    assert result.transcript[3]["content"].startswith("Run 1: peak 601 K\nxxx")


async def test_the_tools_of_a_call_count_against_the_tail():
    """REQ-016-25: the tail is the one the loop would keep, which depends on its tools."""
    bulky = [{"type": "function", "function": {"name": "thermal", "description": "d" * 2_400}}]
    calls = [
        RecordedCall("large", call.messages, bulky, text=call.text, tool_calls=call.tool_calls)
        for call in _calls(6, result=800)  # 240 tokens per turn
    ]

    result = await replay(calls, STUBS, budget=BUDGET, compactor=_compactor())

    # 642 tokens of tools, system prompt and task and 175 for a summary leave 583 under the
    # threshold: a tail of 291, one turn. Without the tools it would be 600, two turns.
    assert BUDGET.estimate([SYSTEM, TASK], tools=bulky) == 642
    assert _events(result)[:5] == [None, None, None, None, "stubs"]
    assert sorted(result.records[0].stubs) == [3, 5, 7]


async def test_stubs_never_summarise_however_large_the_list_stays():
    """REQ-016-25."""
    llm = Summariser()

    result = await replay(NOTES, STUBS, budget=BUDGET, compactor=_compactor(llm))

    assert llm.requests == [] and result.summaries == {} and result.failures == []
    assert _events(result) == [
        None,
        None,
        None,
        None,
        "stubs",
        "stubs",
        "stubs",
        "stubs",
        "stubs",
        None,
    ]
    assert result.stubbed == {3, 5, 7, 9, 11, 13, 15}
    assert result.steps[-1].tokens_sent == 2_587 > BUDGET.hard_limit
    assert not any(is_summary_message(message) for message in result.context)


async def test_stubs_use_the_loops_own_description_of_a_result():
    """REQ-016-25."""
    compactor = _compactor(describe_result=lambda tool, message: f"kept {message['tool_call_id']}")

    result = await replay(RESULTS, STUBS, budget=BUDGET, compactor=compactor)

    assert result.context[5]["content"] == "[thermal] kept c2"


async def test_nothing_happens_under_the_threshold_or_with_an_unknown_window():
    """REQ-016-25."""
    for strategy in (STUBS, COMPACT, TAIL_ONLY):
        llm = Summariser()
        short = await replay(RESULTS[:4], strategy, budget=BUDGET, compactor=_compactor(llm))
        unknown = await replay(NOTES, strategy, budget=UNKNOWN, compactor=_compactor(llm))

        for result in (short, unknown):
            assert result.context == result.transcript and set(_events(result)) == {None}
            assert (result.stubbed, result.records, llm.requests) == (frozenset(), [], [])


# --- replay: compact -------------------------------------------------------------------


async def test_compact_is_stubs_alone_while_they_fit():
    """REQ-016-25."""
    llm = Summariser()

    compacted = await replay(RESULTS, COMPACT, budget=BUDGET, compactor=_compactor(llm))
    stubbed = await replay(RESULTS, STUBS, budget=BUDGET, compactor=_compactor())

    assert llm.requests == []
    assert (compacted.context, compacted.steps, compacted.stubbed) == (
        stubbed.context,
        stubbed.steps,
        stubbed.stubbed,
    )
    assert [sorted(record.stubs) for record in compacted.records] == [[3, 5, 7], [9, 11, 13]]
    assert [record.anchors["tools"] for record in compacted.records] == [["thermal"]] * 2


async def test_compact_summarises_when_stubs_do_not_fit_and_updates_the_summary_later():
    """REQ-016-25."""
    llm = Summariser()

    result = await replay(NOTES, COMPACT, budget=BUDGET, compactor=_compactor(llm))

    assert _events(result) == [
        None,
        None,
        None,
        None,
        "stubs",
        "summary",
        None,
        None,
        "summary",
        None,
    ]
    assert [(step.tokens_full, step.tokens_sent) for step in result.steps[4:]] == [
        (1_655, 1_362),
        (2_057, 505),
        (2_459, 908),
        (2_862, 1_310),
        (3_264, 505),
        (3_271, 513),
    ]
    assert len(llm.requests) == 2 and result.strategy == "compact"
    assert "<previous-summary>" not in llm.requests[0] and "note 1 note 1" in llm.requests[0]
    assert "[thermal] Run 1: peak 601 K" in llm.requests[0] and "xxxx" not in llm.requests[0]
    assert "<previous-summary>\n## Goal\nSummary 1.\n</previous-summary>" in llm.requests[1]
    assert "note 1 note 1" not in llm.requests[1] and "note 5 note 5" in llm.requests[1]
    # The task is pinned; the summary follows it; the tail is the newest turn and the answer.
    assert result.origins == [0, 1, None, 16, 17, 18]
    assert result.context[:2] == [SYSTEM, TASK] and result.context[1] is TASK
    assert is_summary_message(result.context[2]) and "Summary 2." in result.context[2]["content"]
    assert "Tools called: thermal" in result.context[2]["content"]
    assert result.context[3:] == result.transcript[16:]
    assert result.summaries == {**dict.fromkeys(range(2, 10), 2), **dict.fromkeys(range(10, 16), 1)}
    assert result.stubbed == frozenset()
    assert [result.fate(index) for index in (0, 1, 2, 9, 10, 15, 16, 18)] == [
        KEPT,
        KEPT,
        SUMMARISED,
        SUMMARISED,
        SUMMARISED,
        SUMMARISED,
        KEPT,
        KEPT,
    ]
    assert [(r.generation, r.based_on, bool(r.covered), r.model) for r in result.records] == [
        (1, 0, False, None),
        (2, 1, True, "large"),
        (3, 2, True, "large"),
    ]
    assert [(r.tokens_before, r.tokens_after) for r in result.records] == [
        (1_655, 1_362),
        (1_764, 505),
        (1_712, 505),
    ]
    assert result.failures == []


async def test_without_a_pin_the_task_is_summarised_and_the_summary_comes_first():
    """REQ-016-25."""
    result = await replay(
        NOTES, COMPACT, budget=BUDGET, compactor=Compactor(Summariser(), model="large")
    )

    assert result.origins == [0, None, 16, 17, 18]
    assert result.summaries[1] == 2 and result.fate(1) == SUMMARISED


async def test_only_the_messages_the_loop_allows_are_condensed():
    """REQ-016-25."""
    held = NOTES[-1].messages[2:6]  # the first two turns belong to a task that is still open
    views = []

    def eligible(view):
        views.append(len(view))
        return lambda index, message: not any(message is other for other in held)

    result = await replay(NOTES, COMPACT, budget=BUDGET, compactor=_compactor(), eligible=eligible)

    # The summary goes in front of the first unpinned message, so before the held turns.
    assert result.origins == [0, 1, None, 2, 3, 4, 5, 16, 17, 18]
    assert all(result.context[index] is held[index - 3] for index in range(3, 7))
    assert sorted(result.summaries) == list(range(6, 16)) and result.stubbed == frozenset()
    # Asked once per call over the threshold, with the list as it is projected then.
    assert views == [10, 11, 11, 11, 11]


async def test_messages_the_loop_holds_back_are_neither_stubbed_nor_dropped():
    """REQ-016-25."""
    held = RESULTS[-1].messages[2:6]

    def eligible(view):
        return lambda index, message: not any(message is other for other in held)

    stubbed = await replay(RESULTS, STUBS, budget=BUDGET, compactor=_compactor(), eligible=eligible)
    dropped = await replay(
        RESULTS, TAIL_ONLY, budget=BUDGET, compactor=_compactor(), eligible=eligible
    )

    # Everything the loop allows, up to the one turn of the tail.
    assert stubbed.stubbed == {7, 9, 11, 13, 15}
    assert all(stubbed.context[index] is held[index - 2] for index in range(2, 6))
    assert dropped.origins == [0, 1, 2, 3, 4, 5, 16, 17, 18]


async def test_with_nothing_eligible_no_summary_is_tried_and_the_list_is_stubbed_where_it_is_sent():
    """REQ-016-25, REQ-016-27: nothing to compact is not a failed compaction."""
    llm = Summariser()
    compactor = _compactor(
        llm, describe_result=lambda tool, message: f"kept {message['tool_call_id']}"
    )

    result = await replay(
        NOTES, COMPACT, budget=BUDGET, compactor=compactor, eligible=lambda view: lambda i, m: False
    )

    assert llm.requests == [] and result.failures == [] and result.records == []
    assert set(_events(result)) == {None}
    # Between the threshold and the hard limit the list is sent whole; over it, stubbed.
    assert [(step.tokens_full, step.tokens_sent) for step in result.steps[3:7]] == [
        (1_253, 1_253),
        (1_655, 1_655),
        (2_057, 1_656),
        (2_459, 1_958),
    ]
    assert result.origins == list(range(19)) and result.stubbed == {3, 5, 7, 9, 11, 13, 15}
    assert result.context[3]["content"] == "[thermal] kept c1"
    assert result.context[17] is result.transcript[17]


async def test_the_summary_message_carries_the_loops_state_digest():
    """REQ-016-25."""
    compactor = _compactor(state_digest=lambda: "Mesh: nut_v3.msh")

    result = await replay(NOTES, COMPACT, budget=BUDGET, compactor=compactor)

    assert result.context[2]["content"].endswith(
        "## Goal\nSummary 2.\n\n## Anchors\nExact names from the condensed turns.\n"
        "- Tools called: thermal\n\n## State\nMesh: nut_v3.msh\n\n[END OF SUMMARY]"
    )


async def test_a_blank_summary_takes_the_place_of_the_real_one():
    """REQ-016-26."""
    result = await replay(NOTES, COMPACT, budget=BUDGET, compactor=_compactor(BlankSummariser()))

    assert result.origins == [0, 1, None, 16, 17, 18]
    assert (
        BLANK_SUMMARY in result.context[2]["content"]
        and result.records[-1].summary == BLANK_SUMMARY
    )


REFUSED = LLMProviderError("upstream timed out", status_code=504, detail="timeout")
# Five turns with notes (403 tokens each), then three short ones of exactly 175 tokens.
QUIET = _loop(*[(1_200, 400)] * 5, *[(0, 541)] * 3)


async def test_a_failed_summary_is_counted_and_tried_again_when_the_list_has_grown():
    """REQ-016-27: a turn of 403 tokens is more than the 350 a failed attempt waits for."""
    llm = Summariser(REFUSED, "   ")

    result = await replay(NOTES, COMPACT, budget=BUDGET, compactor=_compactor(llm))

    assert BUDGET.retry_tokens == 350
    assert _events(result) == [
        None,
        None,
        None,
        None,
        "stubs",
        "failed",
        "failed",
        "summary",
        None,
        None,
    ]
    assert len(llm.requests) == 3
    assert result.failures == [
        "LLMProviderError: upstream timed out",
        "CompactionFailed: The summary call returned no text",
    ]
    assert len(result.records) == 2
    assert result.summaries == dict.fromkeys(range(2, 14), 1)
    assert result.origins == [0, 1, None, *range(14, 19)]
    # While the summary fails, the older results are stubbed in what is sent over the hard limit.
    assert [step.tokens_sent for step in result.steps[5:8]] == [1_764, 1_971, 505]


async def test_a_failed_summary_is_not_tried_again_while_the_list_has_grown_little():
    """REQ-016-27."""
    llm = Summariser(REFUSED, REFUSED)

    result = await replay(QUIET, COMPACT, budget=BUDGET, compactor=_compactor(llm))

    # The summary fails at 1,764 tokens, so the mark is 2,114. One short turn more is under
    # it, two are exactly at it, and three are the first list above it.
    assert BUDGET.estimate(_turn(6, 0, 541)) == 175
    assert _events(result)[4:] == ["stubs", "failed", None, None, "failed", None]
    assert len(llm.requests) == 2 and len(result.failures) == 2
    assert result.summaries == {} and result.origins == list(range(19))
    # Over the hard limit the older results are stubbed in what is sent, as a loop does.
    assert result.stubbed == {3, 5, 7, 9, 11}
    assert result.context[11]["content"] == "[thermal] Run 5: peak 605 K"
    assert [result.fate(index) for index in (3, 11, 12, 13)] == [STUBBED, STUBBED, KEPT, KEPT]


async def test_an_error_that_is_not_the_clients_stops_the_replay():
    """REQ-016-27."""
    with pytest.raises(RuntimeError, match="bug in the fake"):
        await replay(
            NOTES,
            COMPACT,
            budget=BUDGET,
            compactor=_compactor(Summariser(RuntimeError("bug in the fake"))),
        )


async def test_a_compaction_that_leaves_the_list_over_the_threshold_waits_for_it_to_grow():
    """REQ-016-27: the first two results are each larger than the threshold."""
    big, short = (0, 6_400), (0, 400)
    llm = Summariser()

    result = await replay(
        _loop(big, big, short, short, short, short),
        COMPACT,
        budget=BUDGET,
        compactor=_compactor(llm),
    )

    # Call 2 has nothing before its tail. Call 3 summarises the first turn and stays at
    # 1,743 tokens, so the next compaction waits for 2,093: calls 4 and 5 are 1,883 and
    # 2,023 tokens as recorded here, and are sent stubbed. Call 6 is over the mark.
    assert _events(result) == [None, None, "summary", None, None, "stubs", None, None]
    assert [step.tokens_sent for step in result.steps[2:6]] == [1_743, 285, 425, 564]
    assert len(llm.requests) == 1 and result.failures == []
    assert result.summaries == {2: 1, 3: 1}
    assert result.origins == [0, 1, None, *range(4, 15)]
    # What calls 4 and 5 stubbed was only in what they sent; call 6 recorded its stub.
    assert result.stubbed == {5}
    assert result.context[4]["content"] == "[thermal] Run 2: peak 602 K"
    assert result.transcript[5]["content"].startswith("Run 2: peak 602 K\nxxx")


async def test_a_compaction_that_gets_under_the_threshold_leaves_no_mark():
    """REQ-016-27: the next list over the threshold is compacted, however little it grew."""
    llm = Summariser()

    result = await replay(
        _loop(*[(1_200, 400)] * 4, (0, 400), (0, 400)),
        COMPACT,
        budget=BUDGET,
        compactor=_compactor(llm),
    )

    # Stubs bring call 5 to 1,362 tokens. Call 6 is 140 tokens more, over the threshold.
    assert _events(result) == [None, None, None, None, "stubs", "summary", None, None]
    assert [step.tokens_sent for step in result.steps[4:6]] == [1_362, 645]
    assert len(llm.requests) == 1


async def test_a_compaction_that_gets_under_the_threshold_ends_the_wait():
    """REQ-016-27."""
    big, small = (0, 6_400), (1_200, 400)
    llm = Summariser()

    result = await replay(
        _loop(big, big, small, (0, 4_000), small),
        COMPACT,
        budget=BUDGET,
        compactor=_compactor(llm),
    )

    # Summary (still over, so a mark of 2,093), stubs (under: no mark). Call 5 is at 1,587
    # tokens before it is compacted, under that mark, and is summarised all the same.
    assert _events(result) == [None, None, "summary", "stubs", "summary", "stubs", None]
    assert [step.tokens_sent for step in result.steps[2:6]] == [1_743, 547, 1_143, 547]
    assert len(llm.requests) == 2 and result.failures == []
    # Stubbing is not a summary: the first two turns went through two, the next two through one.
    assert result.summaries == {2: 2, 3: 2, 4: 1, 5: 1, 6: 1, 7: 1}
    assert result.stubbed == {9}


async def test_a_fixed_part_over_the_threshold_is_never_summarised():
    """REQ-016-27: the system prompt, tools and pinned messages are what no summary removes."""
    llm = Summariser()
    pinned = NOTES[-1].messages[:10]  # 1,655 tokens with the tools

    def is_pinned(index, message):
        return any(message is other for other in pinned)

    result = await replay(
        NOTES, COMPACT, budget=BUDGET, compactor=Compactor(llm, model="large", pinned=is_pinned)
    )

    assert llm.requests == [] and result.summaries == {} and result.records == []
    assert set(_events(result)) == {None}
    assert result.origins == list(range(19))
    # Over the hard limit the unpinned results before the tail are stubbed where they are sent.
    # A fixed part over the threshold leaves the tail its minimum, the newest group: the answer.
    assert result.stubbed == {11, 13, 15, 17}


@pytest.mark.parametrize(
    ("system", "tools", "floor"),
    [
        ({"role": "system", "content": "rule " * 1_200}, TOOLS, 1_538),
        (
            SYSTEM,
            [{"type": "function", "function": {"name": "thermal", "description": "d" * 5_800}}],
            1_492,
        ),
    ],
)
async def test_the_system_prompt_and_the_tools_count_as_fixed(system, tools, floor):
    """REQ-016-27."""
    calls = [
        RecordedCall(
            "large", [system, *call.messages[1:]], tools, text=call.text, tool_calls=call.tool_calls
        )
        for call in NOTES
    ]
    llm = Summariser()

    result = await replay(calls, COMPACT, budget=BUDGET, compactor=_compactor(llm))

    # Over the threshold only because of the large part: without it the rest is far under.
    assert BUDGET.estimate([system, TASK], tools=tools) == floor > BUDGET.threshold
    without_large_part = min(BUDGET.estimate([TASK], tools=tools), BUDGET.estimate([system, TASK]))
    assert without_large_part < 50
    assert llm.requests == [] and result.records == [] and set(_events(result)) == {None}
    # The tail is its minimum, the newest group, so every result before the answer is stubbed.
    assert result.stubbed == {3, 5, 7, 9, 11, 13, 15, 17}


async def test_the_fixed_part_is_measured_once_at_the_first_call_over_the_threshold():
    """REQ-016-27: as a loop does, so messages pinned later do not stop it."""
    llm = Summariser()
    later = NOTES[-1].messages[8:16]  # turns 4 to 7, pinned as they arrive

    def is_pinned(index, message):
        return any(message is other for other in later)

    result = await replay(
        NOTES, COMPACT, budget=BUDGET, compactor=Compactor(llm, model="large", pinned=is_pinned)
    )

    # At the first call over the threshold only turn 4 is pinned; at the end the pins alone are over it.
    assert BUDGET.estimate([SYSTEM, *later], tools=TOOLS) == 1_645 > BUDGET.threshold
    # With the pins over the threshold the tail is the newest unpinned group, and nothing more:
    # turn 3 is summarised when turn 8 arrives. That leaves the list over the threshold,
    # and the answer adds too little for another summary.
    assert _events(result) == [None, None, None, None, "summary", None, None, None, "summary", None]
    assert len(llm.requests) == 2
    assert result.origins == [0, None, *range(8, 19)]


# --- replay: tail-only -----------------------------------------------------------------


async def test_tail_only_drops_what_a_summary_would_cover_and_writes_none():
    """REQ-016-25."""
    llm = Summariser()

    result = await replay(NOTES, TAIL_ONLY, budget=BUDGET, compactor=_compactor(llm))

    assert llm.requests == [] and result.strategy == "tail-only"
    assert _events(result) == [None, None, None, None, "dropped", None, None, "dropped", None, None]
    assert result.origins == [0, 1, 14, 15, 16, 17, 18]
    assert result.context == [SYSTEM, TASK, *result.transcript[14:]]
    assert not any(is_summary_message(message) for message in result.context)
    assert result.summaries == {} and result.stubbed == frozenset()
    assert [result.fate(index) for index in (1, 2, 13, 14)] == [KEPT, DROPPED, DROPPED, KEPT]
    assert [record.summary for record in result.records] == [None, None]
    assert [(step.tokens_full, step.tokens_sent) for step in result.steps[4:6]] == [
        (1_655, 448),
        (2_057, 850),
    ]


async def test_tail_only_drops_where_stubs_would_have_been_enough():
    """REQ-016-25: it is the floor, so it never keeps a stub."""
    result = await replay(RESULTS, TAIL_ONLY, budget=BUDGET, compactor=_compactor())

    assert result.origins == [0, 1, 14, 15, 16, 17, 18] and result.stubbed == frozenset()
    assert _events(result).count("dropped") == 2
