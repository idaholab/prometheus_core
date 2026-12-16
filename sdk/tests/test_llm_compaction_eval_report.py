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

"""The compaction evaluation kit's scores and report (spec 016)."""

from __future__ import annotations

import itertools
import json
import re

import pytest

from prometheus_api.llm_client import ChatResponse, Compactor, ContextBudget, LLMProviderError
from prometheus_api.llm_client.compaction_eval import (
    COMPACT,
    CORRECT,
    DROPPED,
    FABRICATED,
    FULL,
    KEPT,
    MISSING,
    NO_CALL,
    STALE,
    STRATEGIES,
    STUBBED,
    STUBS,
    SUMMARISED,
    TAIL_ONLY,
    TODAY,
    UNANSWERED,
    WRONG,
    WRONG_TOOL,
    Answers,
    BlankSummariser,
    Probe,
    RecordedCall,
    RecordingClient,
    ask,
    bind,
    markdown,
    replay,
    report,
    score,
    survives,
)

SYSTEM = {"role": "system", "content": "You are an engineering assistant."}
TASK = {"role": "user", "content": "Screen the alloys. Keep every peak below 700 K."}
TOOLS = [{"type": "function", "function": {"name": "thermal", "parameters": {"type": "object"}}}]
# threshold 1,400, hard limit 1,800, tail 700 tokens, at four characters per token.
BUDGET = ContextBudget(window=2_000, reserve_output=0)
SUMMARY = "## Goal\nScreen the alloys.\n## Results\nRun 1 peaked at 601 K."


def _loop(turns: int = 8, *, note: int = 1_200, result: int = 400) -> list[RecordedCall]:
    """A recorded loop of *turns* ``thermal`` calls with long notes, and a closing answer."""
    calls, messages = [], [SYSTEM, TASK]
    for n in range(1, turns + 1):
        reply = [{"id": f"c{n}", "name": "thermal", "arguments": {"run": n}}]
        calls.append(
            RecordedCall(alias="large", messages=list(messages), tools=TOOLS, tool_calls=reply)
        )
        call = {
            "id": f"c{n}",
            "type": "function",
            "function": {"name": "thermal", "arguments": json.dumps({"run": n})},
        }
        messages += [
            {"role": "assistant", "content": f"note {n} " * (note // 8), "tool_calls": [call]},
            {
                "role": "tool",
                "tool_call_id": f"c{n}",
                "content": f"Run {n}: peak {600 + n} K\n" + "x" * result,
            },
        ]
    calls.append(RecordedCall(alias="large", messages=list(messages), tools=TOOLS, text="Done."))
    return calls


# Stubs cannot shrink the notes, so the compact strategy needs summaries.
NOTES = _loop()


def _peak(run: int, **fields) -> Probe:
    return Probe(
        id=f"peak-{run}",
        category="result_value",
        question=f"What was the peak of run {run}?",
        kind="number",
        unit=("K",),
        source={"tool": "thermal", "where": {"run": run}, "pattern": r"peak (\d+) K"},
        **fields,
    )


PROBES = [
    _peak(1, stale=("599",)),
    _peak(5),
    _peak(8),
    Probe(
        id="limit",
        category="constraint",
        question="Which peak must no run exceed?",
        kind="number",
        unit=("K",),
        expected=("700",),
        source={"text": "below"},
    ),
    Probe(id="mesher", category="decision", question="Which mesher was chosen?"),
]


class Summariser:
    """Stands in for the summariser's ``AsyncLLMClient``: one summary, numbered, or errors."""

    def __init__(self, *replies: str | Exception) -> None:
        self.replies = list(replies)
        self.count = 0

    async def chat(self, messages, model=None, **kwargs):
        self.count += 1
        reply = self.replies.pop(0) if self.replies else f"{SUMMARY} Summary {self.count}."
        if isinstance(reply, Exception):
            raise reply
        return ChatResponse(
            text=reply,
            model_alias=model,
            provider_model=None,
            usage={"prompt_tokens": 900 + self.count},
            raw=None,
        )


class Reader:
    """Stands in for the probed model: it finds an answer only when its context states it."""

    def __init__(self, facts) -> None:
        self.facts = facts

    async def chat(self, messages, **kwargs):
        context, questions = messages[:-1], messages[-1]["content"]
        answers = {
            fact.probe.id: f"{fact.expected[0]} K" if survives(fact, context) else None
            for fact in self.facts
            if f"- {fact.probe.id}:" in questions
        }
        return ChatResponse(
            text=json.dumps(answers), model_alias="large", provider_model=None, usage=None, raw=None
        )


def _is_task(index: int, message: dict) -> bool:
    return message is TASK


async def _replayed(strategy: str, summariser=None):
    """NOTES under *strategy*, and the calls its compactor's model received."""
    ticks = itertools.count()
    recorder = RecordingClient(summariser or Summariser(), clock=lambda: next(ticks) * 0.75)
    compactor = Compactor(recorder, model="large", pinned=_is_task)
    result = await replay(NOTES, strategy, budget=BUDGET, compactor=compactor)
    return result, recorder.recording.calls


def _probe(verdict: str = CORRECT, **fields) -> dict:
    """One probe of a row, as ``score`` writes it."""
    probe = {
        "id": "p",
        "category": "result_value",
        "verdict": verdict,
        "stated": True,
        "corrected": False,
        "survives": True,
        "fate": KEPT,
        "summaries": 0,
    }
    return {**probe, **fields}


NEVER_STATED = {"stated": False, "survives": False, "fate": None}


def _run(arm: str = COMPACT, *, sent=(100, 200, 300), full=None, summaries=(), **fields) -> dict:
    """One row, as ``score`` writes it. *summaries* are (step, prompt, reply, seconds)."""
    row = {
        "arm": arm,
        "strategy": arm,
        "conversation": "screening",
        "window": 2_000,
        "threshold": 1_400,
        "repeat": 0,
        "probes": [],
        "follow_ups": {},
        "steps": [
            {"tokens_full": whole, "tokens_sent": part, "event": None}
            for whole, part in zip(full or sent, sent)
        ],
        "compactions": [],
        "summary_calls": [
            {
                "step": step,
                "prompt_tokens": prompt,
                "reply_tokens": reply,
                "seconds": seconds,
                "usage": None,
                "error": None,
            }
            for step, prompt, reply, seconds in summaries
        ],
        "failures": [],
        "errors": [],
    }
    return {**row, **fields}


def _arm(rows, name: str = COMPACT, **options) -> dict:
    """The report's entry of one arm, which must have exactly one."""
    (entry,) = [arm for arm in report(rows, **options)["arms"] if arm["arm"] == name]
    return entry


def _spread(*values: float) -> dict:
    """What the report says about one number that had these values over the repeats."""
    return pytest.approx(
        {
            "mean": sum(values) / len(values),
            "min": min(values),
            "max": max(values),
            "n": len(values),
        }
    )


# --- score ----------------------------------------------------------------------------


async def test_a_row_holds_what_a_replay_cost_and_what_became_of_every_fact():
    """REQ-016-34, REQ-016-35."""
    result, calls = await _replayed(COMPACT)
    facts = bind(PROBES, result.transcript)
    answers = Answers(
        given={"peak-1": "601 K", "peak-8": "608 K", "limit": None, "mesher": "gmsh"},
        unanswered=("peak-5",),
        errors=("LLMProviderError: boom",),
    )
    follow_ups = {"redo": CORRECT}

    row = score(
        result,
        facts,
        answers,
        budget=BUDGET,
        conversation="screening",
        repeat=2,
        follow_ups=follow_ups,
        summary_calls=calls,
    )

    assert {name: row[name] for name in ("arm", "strategy", "conversation", "repeat")} == {
        "arm": COMPACT,
        "strategy": COMPACT,
        "conversation": "screening",
        "repeat": 2,
    }
    assert (row["window"], row["threshold"]) == (2_000, 1_400)
    assert [tuple(probe.values()) for probe in row["probes"]] == [
        ("peak-1", "result_value", CORRECT, True, True, True, SUMMARISED, 2),
        ("peak-5", "result_value", UNANSWERED, True, False, False, SUMMARISED, 1),
        ("peak-8", "result_value", CORRECT, True, False, True, KEPT, 0),
        ("limit", "constraint", MISSING, True, False, True, KEPT, 0),
        ("mesher", "decision", FABRICATED, False, False, False, None, 0),
    ]
    assert list(row["probes"][0]) == [
        "id",
        "category",
        "verdict",
        "stated",
        "corrected",
        "survives",
        "fate",
        "summaries",
    ]
    assert [tuple(step.values()) for step in row["steps"]] == [
        (53, 53, None),
        (455, 455, None),
        (858, 858, None),
        (1_260, 1_260, None),
        (1_662, 1_369, "stubs"),
        (2_064, 526, "summary"),
        (2_467, 928, None),
        (2_869, 1_330, None),
        (3_271, 526, "summary"),
        (3_279, 533, None),
    ]
    assert list(row["steps"][0]) == ["tokens_full", "tokens_sent", "event"]
    assert row["compactions"] == [[1_662, 1_369], [1_771, 526], [1_733, 526]]
    assert row["summary_calls"] == [
        {
            "step": 5,
            "prompt_tokens": BUDGET.estimate(calls[0].messages),
            "reply_tokens": BUDGET.estimate([{"role": "assistant", "content": calls[0].text}]),
            "seconds": 0.75,
            "usage": {"prompt_tokens": 901},
            "error": None,
        },
        {
            "step": 8,
            "prompt_tokens": 1_256,
            "reply_tokens": 24,
            "seconds": 0.75,
            "usage": {"prompt_tokens": 902},
            "error": None,
        },
    ]
    assert (row["summary_calls"][0]["prompt_tokens"], row["summary_calls"][0]["reply_tokens"]) == (
        1_482,
        24,
    )
    assert row["follow_ups"] == {"redo": CORRECT} and row["follow_ups"] is not follow_ups
    assert (row["failures"], row["errors"]) == ([], ["LLMProviderError: boom"])
    assert json.loads(json.dumps(row)) == row


async def test_a_row_is_named_after_its_strategy_unless_an_arm_is_given():
    """REQ-016-34."""
    result, calls = await _replayed(TODAY)
    facts = bind(PROBES, result.transcript)

    plain = score(result, facts, Answers(), budget=BUDGET)
    named = score(result, facts, Answers(), budget=BUDGET, arm="today-80")

    assert calls == []
    assert (plain["arm"], plain["strategy"], plain["conversation"], plain["repeat"]) == (
        TODAY,
        TODAY,
        "",
        0,
    )
    assert (named["arm"], named["strategy"]) == ("today-80", TODAY)
    assert plain["follow_ups"] == {} and plain["summary_calls"] == [] and plain["errors"] == []
    assert plain["compactions"] == []
    assert {probe["verdict"] for probe in plain["probes"]} == {UNANSWERED}
    # The first run is cut from the list; the constraint is in the task, which stays.
    assert [(probe["survives"], probe["fate"]) for probe in plain["probes"]] == [
        (False, DROPPED),
        (True, KEPT),
        (True, KEPT),
        (True, KEPT),
        (False, None),
    ]


async def test_a_row_names_the_window_and_the_threshold_of_its_budget():
    """REQ-016-34."""
    result, _ = await _replayed(FULL)
    budget = ContextBudget(window=3_000, reserve_output=1_000)

    row = score(result, [], Answers(), budget=budget)

    assert (budget.usable, budget.hard_limit) == (2_000, 1_800)
    assert (row["window"], row["threshold"]) == (3_000, 1_400)


async def test_a_failed_summary_call_is_a_call_that_was_paid_for():
    """REQ-016-35."""
    refused = LLMProviderError("boom", status_code=504, detail="timeout")
    result, calls = await _replayed(COMPACT, Summariser(refused))

    row = score(result, [], Answers(), budget=BUDGET, summary_calls=calls)

    assert [step["event"] for step in row["steps"]][4:7] == ["stubs", "failed", "summary"]
    failed, worked = row["summary_calls"][:2]
    assert failed == {
        "step": 5,
        "prompt_tokens": 1_482,
        "reply_tokens": 0,
        "seconds": 0.75,
        "usage": None,
        "error": "LLMProviderError: boom",
    }
    assert (worked["step"], worked["error"], worked["reply_tokens"]) == (6, None, 24)
    assert row["failures"] == ["LLMProviderError: boom"]
    assert row["probes"] == []


async def test_a_row_refuses_summary_calls_that_are_not_the_replays():
    """REQ-016-35."""
    compacted, calls = await _replayed(COMPACT)
    whole, none = await _replayed(FULL)

    with pytest.raises(ValueError, match="2 times and 0 calls were recorded"):
        score(compacted, [], Answers(), budget=BUDGET)
    with pytest.raises(ValueError, match="0 times and 2 calls were recorded"):
        score(whole, [], Answers(), budget=BUDGET, summary_calls=calls)
    assert none == [] and len(calls) == 2


# --- report: answers ------------------------------------------------------------------


def test_recall_is_the_share_of_the_stated_facts_that_were_answered_correctly():
    """REQ-016-36, REQ-016-37."""
    rows = [
        _run(
            repeat=0,
            probes=[
                _probe(CORRECT),
                _probe(WRONG),
                _probe(MISSING),
                _probe(UNANSWERED),
                _probe(CORRECT, **NEVER_STATED),
            ],
        ),
        _run(repeat=1, probes=[_probe(CORRECT), _probe(CORRECT), _probe(STALE)]),
    ]

    arm = _arm(rows)

    assert arm["recall"] == _spread(1 / 3, 2 / 3)
    assert (arm["runs"], arm["repeats"], arm["window"]) == (2, 2, 2_000)


def test_a_repeat_is_pooled_over_its_conversations():
    """REQ-016-36."""
    rows = [
        _run(conversation="a", probes=[_probe(CORRECT)]),
        _run(conversation="b", probes=[_probe(WRONG), _probe(WRONG), _probe(MISSING)]),
    ]

    result = report(rows)

    assert result["arms"][0]["recall"] == {"mean": 0.25, "min": 0.25, "max": 0.25, "n": 1}
    assert (result["arms"][0]["runs"], result["arms"][0]["repeats"]) == (2, 1)
    assert result["conversations"] == ["a", "b"]


def test_recall_is_split_by_category_fate_survival_and_summaries():
    """REQ-016-37."""
    probes = [
        _probe(CORRECT, category="constraint"),
        _probe(WRONG, category="artifact_id", fate=STUBBED, survives=False),
        _probe(CORRECT, category="artifact_id", fate=STUBBED),
        _probe(CORRECT, fate=SUMMARISED, summaries=1),
        _probe(MISSING, fate=SUMMARISED, summaries=2, survives=False),
        _probe(MISSING, fate=SUMMARISED, summaries=2, survives=False),
        _probe(CORRECT, fate=SUMMARISED, summaries=2),
        _probe(MISSING, fate=DROPPED, survives=False),
        # Neither a fact that was never stated nor one that got no answer is recall.
        _probe(CORRECT, category="decision", **NEVER_STATED),
        _probe(UNANSWERED, category="open_item", fate=DROPPED, survives=False),
    ]

    arm = _arm([_run(probes=probes)])

    assert arm["recall"] == _spread(4 / 8)
    assert arm["by_category"] == {
        "artifact_id": _spread(1 / 2),
        "constraint": _spread(1.0),
        "result_value": _spread(2 / 5),
    }
    assert list(arm["by_category"]) == ["artifact_id", "constraint", "result_value"]
    assert arm["by_fate"] == {
        DROPPED: _spread(0.0),
        KEPT: _spread(1.0),
        STUBBED: _spread(1 / 2),
        SUMMARISED: _spread(2 / 4),
    }
    assert arm["by_survival"] == {"gone": _spread(0.0), "present": _spread(1.0)}
    assert arm["decay"] == {"1": _spread(1.0), "2": _spread(1 / 3)}


def test_a_group_counts_only_the_repeats_that_have_it():
    """REQ-016-36, REQ-016-37."""
    rows = [
        _run(repeat=0, probes=[_probe(CORRECT), _probe(WRONG, category="constraint")]),
        _run(repeat=1, probes=[_probe(WRONG)]),
    ]

    arm = _arm(rows)

    assert arm["by_category"] == {"constraint": _spread(0.0), "result_value": _spread(1.0, 0.0)}
    assert arm["by_category"]["constraint"]["n"] == 1


def test_fabrication_is_the_share_of_never_stated_facts_that_got_an_answer():
    """REQ-016-37."""
    probes = [
        _probe(FABRICATED, **NEVER_STATED),
        _probe(CORRECT, **NEVER_STATED),
        _probe(CORRECT, **NEVER_STATED),
        _probe(UNANSWERED, **NEVER_STATED),
        _probe(WRONG),
    ]

    arm = _arm([_run(probes=probes)])

    assert arm["fabrication"] == _spread(1 / 3)
    assert arm["recall"] == _spread(0.0)


def test_stale_is_the_share_of_corrected_facts_answered_with_the_old_value():
    """REQ-016-37."""
    probes = [
        _probe(STALE, corrected=True),
        _probe(CORRECT, corrected=True),
        _probe(WRONG, corrected=True),
        _probe(MISSING, corrected=True),
        _probe(UNANSWERED, corrected=True),
        _probe(WRONG),
        _probe(FABRICATED, corrected=True, **NEVER_STATED),
    ]

    assert _arm([_run(probes=probes)])["stale"] == _spread(1 / 4)


def test_survival_and_unanswered_count_every_probe_graded_or_not():
    """REQ-016-37."""
    probes = [
        _probe(CORRECT),
        _probe(UNANSWERED),
        _probe(UNANSWERED, survives=False),
        _probe(MISSING, survives=False),
        _probe(WRONG, survives=False),
        _probe(UNANSWERED, **NEVER_STATED),
    ]

    arm = _arm([_run(probes=probes)])

    assert arm["survival"] == _spread(2 / 5)
    assert arm["unanswered"] == _spread(3 / 6)


def test_continuation_is_the_share_of_follow_ups_answered_with_the_right_call():
    """REQ-016-37."""
    rows = [
        _run(conversation="a", follow_ups={"redo": CORRECT, "export": WRONG_TOOL}),
        _run(conversation="b", follow_ups={"redo": NO_CALL}),
        _run(conversation="a", repeat=1, follow_ups={"redo": CORRECT, "export": CORRECT}),
    ]

    assert _arm(rows)["continuation"] == _spread(1 / 3, 1.0)


def test_a_number_without_a_value_is_none():
    """REQ-016-36."""
    arm = _arm([_run()])

    for name in ("recall", "fabrication", "stale", "survival", "unanswered", "continuation"):
        assert arm[name] is None, name
    for name in ("by_category", "by_fate", "by_survival", "decay"):
        assert arm[name] == {}, name
    assert arm["size"]["compaction"] is None
    assert arm["cost"]["against_baseline"] is None and arm["cost"]["break_even"] is None
    assert arm["cost"]["summarised_runs"] == 0
    assert arm["cost"]["summary_calls"] == _spread(0)
    assert (arm["summary_failures"], arm["probe_errors"]) == ({}, {})


# --- report: size and cost ------------------------------------------------------------


def test_size_is_what_is_left_and_how_much_a_compaction_took_off():
    """REQ-016-38."""
    rows = [
        _run(
            conversation="a",
            sent=(100, 1_500, 400),
            full=(100, 1_500, 2_000),
            compactions=[[1_500, 600], [2_500, 400]],
        ),
        _run(conversation="b", sent=(100, 1_400, 1_401, 600), full=(100, 1_400, 1_401, 4_000)),
        _run(repeat=1, sent=(100, 300), full=(100, 300), compactions=[[1_000, 500]]),
    ]

    size = _arm(rows)["size"]

    assert size["context"] == _spread(1_000 / 6_000, 1.0)
    assert size["compaction"] == _spread(1_000 / 4_000, 0.5)
    # Over the threshold means above it: 1,400 at a threshold of 1,400 is not.
    assert size["over_threshold"] == _spread(2 / 7, 0.0)


def test_no_list_is_over_an_unknown_threshold():
    """REQ-016-38."""
    rows = [_run(window=None, threshold=None, sent=(100, 9_000, 9_000))]

    arm = _arm(rows)

    assert arm["window"] is None
    assert arm["size"]["over_threshold"] == _spread(0.0)


def test_cost_adds_the_lists_the_loop_sent_and_the_summary_calls():
    """REQ-016-38."""
    rows = [
        _run(conversation="a", sent=(100, 200, 300), summaries=[(1, 90, 10, 1.5), (2, 50, 5, 0.5)]),
        _run(conversation="b", sent=(1_000, 50)),
        _run(repeat=1, sent=(100, 200, 300, 400), summaries=[(1, 70, 30, 2.5)]),
    ]

    cost = _arm(rows)["cost"]

    # The last step is the list after the last reply: no call sent it.
    assert cost["loop_tokens"] == _spread(1_300, 600)
    assert cost["summary_calls"] == _spread(2, 1)
    assert cost["summary_prompt_tokens"] == _spread(140, 70)
    assert cost["summary_reply_tokens"] == _spread(15, 30)
    assert cost["summary_seconds"] == _spread(2.0, 2.5)
    assert cost["against_baseline"] is None


def test_cost_is_set_against_the_baseline_of_the_same_conversation_and_window():
    """REQ-016-38."""
    rows = [
        _run(TODAY, conversation="a", sent=(100, 100, 100, 100, 100)),
        _run(TODAY, conversation="b", sent=(200, 200, 200)),
        # Not a baseline for the runs below: a later run of "a", and another window.
        _run(TODAY, conversation="a", repeat=1, sent=(900, 900, 900, 900, 900)),
        _run(TODAY, conversation="c", window=4_000, sent=(10, 10)),
        _run(conversation="a", sent=(100, 40, 40, 40, 40), summaries=[(1, 90, 10, 1.0)]),
        _run(conversation="b", sent=(200, 100, 100)),
        _run(conversation="c", sent=(5_000, 5_000)),
        _run(conversation="a", repeat=1, sent=(100, 100, 100, 100, 100)),
    ]

    result = report(rows)
    today, compact = result["arms"][0], result["arms"][2]

    assert (result["baseline"], today["arm"], compact["arm"]) == (TODAY, TODAY, COMPACT)
    # a: 100 + (40 + 100) + 40 + 40 against 400; b: 300 against 400; c has no baseline.
    assert compact["cost"]["against_baseline"] == _spread(620 / 800, 1.0)
    assert today["cost"]["against_baseline"] == _spread(1.0, 3_600 / 400)
    assert compact["cost"]["summarised_runs"] == 1 and today["cost"]["summarised_runs"] == 0
    # The baseline at the other window is its own entry, set against itself.
    wide = result["arms"][1]
    assert (wide["arm"], wide["window"]) == (TODAY, 4_000)
    assert wide["cost"]["against_baseline"] == _spread(1.0)


def test_the_baseline_arm_can_be_named():
    """REQ-016-38."""
    rows = [
        _run(TODAY, sent=(100, 100, 0)),
        _run(FULL, sent=(100, 300, 0)),
        _run("today-80", strategy=TODAY, sent=(100, 700, 0)),
        _run(sent=(100, 100, 0)),
    ]

    assert _arm(rows)["cost"]["against_baseline"] == _spread(1.0)
    assert _arm(rows, baseline=FULL)["cost"]["against_baseline"] == _spread(0.5)
    assert _arm(rows, baseline="today-80")["cost"]["against_baseline"] == _spread(0.25)
    assert report(rows, baseline=FULL)["baseline"] == FULL
    assert _arm(rows, baseline="none")["cost"]["against_baseline"] is None


def test_break_even_counts_the_calls_from_the_first_summary_call_on():
    """REQ-016-38."""
    base = _run(TODAY, sent=(100, 100, 100, 100, 100))
    # 140 against 100, then 200 against 200. What the first call saved does not count.
    quick = _run(sent=(0, 40, 60, 40, 40), summaries=[(1, 90, 10, 1.0)])
    # 500, 540, 580 against 100, 200, 300: never.
    never = _run(conversation="other", sent=(100, 40, 40, 40, 40), summaries=[(1, 450, 10, 1.0)])
    other = _run(TODAY, conversation="other", sent=(100, 100, 100, 100, 100))
    # 240 against 100, then 280 against 200, then a second summary after the last call.
    twice = _run(
        repeat=1, sent=(100, 100, 40, 40, 40), summaries=[(2, 150, 50, 1.0), (4, 90, 10, 1.0)]
    )
    # 150 against 100, then 190 + 40 against 200, then 270 against 300.
    slow = _run(
        conversation="other",
        repeat=1,
        sent=(100, 100, 40, 40, 40),
        summaries=[(1, 40, 10, 1.0), (2, 30, 10, 1.0)],
    )

    alone = _arm([base, quick])["cost"]
    cost = _arm([base, other, quick, never, twice, slow])["cost"]

    assert alone["break_even"] == _spread(2) and alone["summarised_runs"] == 1
    assert cost["break_even"] == _spread(2, 3)
    assert cost["summarised_runs"] == 4


def test_a_run_whose_only_summary_follows_the_last_call_never_breaks_even():
    """REQ-016-38."""
    rows = [
        _run(TODAY, sent=(100, 100, 100)),
        _run(sent=(100, 100, 40), summaries=[(2, 30, 10, 1.0)]),
    ]

    cost = _arm(rows)["cost"]

    assert cost["break_even"] is None and cost["summarised_runs"] == 1
    assert cost["against_baseline"] == _spread(240 / 200)


def test_failures_are_counted_by_reason():
    """REQ-016-39."""
    shrink = "CompactionFailed: The summary did not shrink the list: {} tokens before, {} after"
    rows = [
        _run(
            failures=["LLMProviderError: boom", shrink.format(1_771, 1_800)],
            errors=["The reply to a probe batch holds no JSON object"],
        ),
        _run(
            repeat=1,
            failures=[shrink.format(1_500, 1_650)],
            errors=["LLMContextWindowError: too long: 9000 tokens", "LLMProviderError: boom"],
        ),
    ]

    arm = _arm(rows)

    assert arm["summary_failures"] == {
        "CompactionFailed: The summary did not shrink the list": 2,
        "LLMProviderError: boom": 1,
    }
    assert list(arm["summary_failures"]) == sorted(arm["summary_failures"])
    assert list(arm["probe_errors"]) == sorted(arm["probe_errors"])
    assert arm["probe_errors"] == {
        "LLMContextWindowError: too long": 1,
        "LLMProviderError: boom": 1,
        "The reply to a probe batch holds no JSON object": 1,
    }


# --- report: shape --------------------------------------------------------------------


def test_the_report_has_one_entry_per_arm_and_window_in_order_of_appearance():
    """REQ-016-36."""
    rows = [
        _run(COMPACT, conversation="b"),
        _run(TODAY, conversation="a"),
        _run(COMPACT, window=4_000, threshold=2_800),
        _run(COMPACT, conversation="a", repeat=1),
        _run("compact-small", repeat=3),
    ]

    result = report(iter(rows))

    assert [(arm["arm"], arm["window"], arm["runs"], arm["repeats"]) for arm in result["arms"]] == [
        (COMPACT, 2_000, 2, 2),
        (TODAY, 2_000, 1, 1),
        (COMPACT, 4_000, 1, 1),
        ("compact-small", 2_000, 1, 1),
    ]
    assert result["conversations"] == ["a", "b", "screening"]
    assert result["runs"] == rows
    assert all(copy is not row for copy, row in zip(result["runs"], rows))
    assert list(result) == ["baseline", "conversations", "arms", "runs"]
    assert report([]) == {"baseline": TODAY, "conversations": [], "arms": [], "runs": []}


def test_a_saved_report_gives_the_same_report_again():
    """REQ-016-36."""
    rows = [
        _run(TODAY, sent=(100, 100, 100)),
        _run(
            sent=(100, 40, 40),
            summaries=[(1, 30, 10, 1.0)],
            probes=[_probe(CORRECT), _probe(MISSING, fate=SUMMARISED, summaries=1)],
            follow_ups={"redo": CORRECT},
            failures=["LLMProviderError: boom"],
        ),
    ]

    first = report(rows)
    saved = json.loads(json.dumps(first))

    assert saved == first
    assert report(saved["runs"]) == first


# --- the whole kit --------------------------------------------------------------------


async def test_every_strategy_of_one_recording_side_by_side():
    """BEH-016-14, BEH-016-15."""
    facts = bind(PROBES, NOTES[-1].after())
    rows = []
    arms = [(strategy, strategy, None) for strategy in STRATEGIES]
    for arm, strategy, summariser in [*arms, ("damaged", COMPACT, BlankSummariser())]:
        result, calls = await _replayed(strategy, summariser)
        answers = await ask(Reader(facts), facts, result.context, model="large", tools=TOOLS)
        rows.append(score(result, facts, answers, budget=BUDGET, arm=arm, summary_calls=calls))

    by_arm = {arm["arm"]: arm for arm in report(rows)["arms"]}

    assert list(by_arm) == [FULL, TODAY, STUBS, COMPACT, TAIL_ONLY, "damaged"]
    assert {name: arm["recall"]["mean"] for name, arm in by_arm.items()} == {
        FULL: 1.0,
        TODAY: 0.75,
        STUBS: 1.0,
        COMPACT: 0.75,
        TAIL_ONLY: 0.5,
        "damaged": 0.5,
    }
    assert all(arm["fabrication"]["mean"] == 0.0 for arm in by_arm.values())
    assert all(arm["unanswered"]["mean"] == 0.0 for arm in by_arm.values())
    # The summary names run 1, which went through two summaries, and not run 5.
    compact = by_arm[COMPACT]
    assert compact["decay"] == {"1": _spread(0.0), "2": _spread(1.0)}
    assert compact["by_fate"] == {KEPT: _spread(1.0), SUMMARISED: _spread(0.5)}
    assert by_arm[TAIL_ONLY]["by_fate"] == {DROPPED: _spread(0.0), KEPT: _spread(1.0)}
    assert by_arm["damaged"]["by_fate"] == {KEPT: _spread(1.0), SUMMARISED: _spread(0.0)}
    assert compact["size"]["context"] == _spread(533 / 3_279)
    assert compact["size"]["compaction"] == _spread((1_369 + 526 + 526) / (1_662 + 1_771 + 1_733))
    assert compact["size"]["over_threshold"] == _spread(0.0)
    assert by_arm[TODAY]["size"]["over_threshold"] == _spread(6 / 10)
    assert compact["cost"]["loop_tokens"] == _spread(7_305)
    assert by_arm[TODAY]["cost"]["loop_tokens"] == _spread(10_936)
    assert compact["cost"]["summary_calls"] == _spread(2)
    assert compact["cost"]["summary_prompt_tokens"] == _spread(1_482 + 1_256)
    assert compact["cost"]["summary_reply_tokens"] == _spread(48)
    assert compact["cost"]["summary_seconds"] == _spread(1.5)
    assert compact["cost"]["against_baseline"] == _spread((7_305 + 2_786) / 10_936)
    assert by_arm[FULL]["cost"]["against_baseline"] == _spread(14_959 / 10_936)
    # 526 + 1,506 against 1,662, then 2,960 against 3,324.
    assert compact["cost"]["break_even"] == _spread(2)
    assert by_arm[STUBS]["cost"]["break_even"] is None


# --- markdown -------------------------------------------------------------------------

SIZES = (100, 1_500, 2_500, 3_000)
CUT_OFF = "CompactionFailed: The summary was cut off at the model's output limit"
NO_JSON = "The reply to a probe batch holds no JSON object"


def _pilot() -> list[dict]:
    """Two arms of one conversation, each twice: what a small benchmark run gives."""
    cut = {"sent": (100, 1_500, 1_500, 800), "full": SIZES}
    compacted = {"sent": (100, 1_500, 600, 700), "full": SIZES, "compactions": [[2_500, 600]]}
    never = {"category": "decision", **NEVER_STATED}
    lost = {"fate": DROPPED, "survives": False}
    return [
        _run(
            TODAY,
            **cut,
            probes=[
                _probe(CORRECT),
                _probe(MISSING, **lost),
                _probe(CORRECT, category="constraint"),
                _probe(CORRECT, **never),
            ],
        ),
        _run(
            TODAY,
            repeat=1,
            **cut,
            probes=[
                _probe(CORRECT),
                _probe(WRONG, **lost),
                _probe(WRONG, category="constraint"),
                _probe(FABRICATED, **never),
            ],
        ),
        _run(
            **compacted,
            summaries=[(2, 900, 100, 2.25)],
            follow_ups={"redo": CORRECT},
            probes=[
                _probe(CORRECT),
                _probe(CORRECT, fate=SUMMARISED, summaries=1),
                _probe(CORRECT, category="constraint"),
                _probe(CORRECT, **never),
            ],
        ),
        _run(
            repeat=1,
            **compacted,
            summaries=[(2, 900, 100, 1.75)],
            follow_ups={"redo": WRONG_TOOL},
            failures=[CUT_OFF],
            errors=[NO_JSON],
            probes=[
                _probe(CORRECT),
                _probe(STALE, fate=SUMMARISED, summaries=1, corrected=True, survives=False),
                _probe(CORRECT, category="constraint"),
                _probe(UNANSWERED, **never),
            ],
        ),
    ]


def _tables(text: str) -> dict[str, list[str]]:
    """The table rows under each heading of a Markdown report."""
    tables: dict[str, list[str]] = {}
    for line in text.splitlines():
        if line.startswith("#"):
            tables[line.lstrip("# ")] = []
        elif line.startswith("|"):
            list(tables.values())[-1].append(line)
    return tables


def _cells(text: str, heading: str, column: str) -> list[str]:
    """One column of the table under *heading*, without its header."""
    rows = [line.strip("|").split(" | ") for line in _tables(text)[heading]]
    position = [cell.strip() for cell in rows[0]].index(column)
    return [row[position].strip() for row in rows[2:]]


def test_a_report_prints_as_one_table_per_question():
    """REQ-016-40, REQ-016-41, BEH-016-16."""
    text = markdown(report(_pilot()))
    tables = _tables(text)

    assert list(tables) == [
        "Compaction benchmark",
        "Answers",
        "Recall by category",
        "Recall by where the answer is",
        "Recall by what became of the message",
        "Size",
        "Cost",
        "Failures",
    ]
    assert text.splitlines()[:3] == [
        "# Compaction benchmark",
        "",
        "Runs: 4. Conversations: 1. Baseline: `today`.",
    ]
    assert tables["Answers"] == [
        "| Arm | Window | Runs | Repeats | Recall | Fabricated | Stale | Follow-up | Unanswered |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        "| `today` | 2,000 | 2 | 2 | 50% (33%–67%) | 50% (0%–100%) | – | – | 0% |",
        "| `compact` | 2,000 | 2 | 2 | 83% (67%–100%) | 0% | 100% | 50% (0%–100%) | 12% (0%–25%) |",
    ]
    assert tables["Recall by category"] == [
        "| Arm | Window | result_value | constraint |",
        "| --- | --- | --- | --- |",
        "| `today` | 2,000 | 50% | 50% (0%–100%) |",
        "| `compact` | 2,000 | 75% (50%–100%) | 100% |",
    ]
    assert tables["Recall by where the answer is"] == [
        "| Arm | Window | In context | Recall, in context | Recall, gone |",
        "| --- | --- | --- | --- | --- |",
        "| `today` | 2,000 | 67% | 75% (50%–100%) | 0% |",
        "| `compact` | 2,000 | 83% (67%–100%) | 100% | 0% |",
    ]
    assert tables["Recall by what became of the message"] == [
        "| Arm | Window | kept | summarised | dropped | summaries: 1 |",
        "| --- | --- | --- | --- | --- | --- |",
        "| `today` | 2,000 | 75% (50%–100%) | – | 0% | – |",
        "| `compact` | 2,000 | 100% | 50% (0%–100%) | – | 50% (0%–100%) |",
    ]
    assert tables["Size"] == [
        "| Arm | Window | Context left | After a compaction | Over threshold |",
        "| --- | --- | --- | --- | --- |",
        "| `today` | 2,000 | 27% | – | 50% |",
        "| `compact` | 2,000 | 23% | 24% | 25% |",
    ]
    assert tables["Cost"] == [
        "| Arm | Window | Loop tokens | Summary calls | Summary prompt tokens "
        "| Summary reply tokens | Summary seconds | Against `today` | Break-even calls |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        "| `today` | 2,000 | 3,100 | 0 | 0 | 0 | 0.0 | 100% | – |",
        "| `compact` | 2,000 | 2,200 | 1 | 900 | 100 | 2.0 (1.8–2.2) | 103% | –, 0 of 2 runs |",
    ]
    assert text[text.index("## Failures") :].splitlines() == [
        "## Failures",
        "",
        f"- `compact` at 2,000, summary calls: 1 × {CUT_OFF}",
        f"- `compact` at 2,000, probe calls: 1 × {NO_JSON}",
    ]


def test_a_markdown_report_is_well_formed():
    """REQ-016-40."""
    text = markdown(report(_pilot()))
    lines = text.splitlines()

    assert text.endswith("\n") and not text.endswith("\n\n")
    assert "\n\n\n" not in text
    # A heading, a table and a list each stand between blank lines.
    for index, line in enumerate(lines):
        if line.startswith("#") and index:
            assert lines[index - 1] == "" and lines[index + 1] == "", line
        if line.startswith("| Arm"):
            assert lines[index - 1] == "", line
    assert re.search(r"\|\n[^|\n]", text) is None
    assert len(re.findall(r"^\| Arm ", text, re.MULTILINE)) == 6
    # Every table has one row per arm, and every row as many cells as its header.
    for heading, rows in _tables(text).items():
        if rows:
            assert len(rows) == 4, heading
            assert len({row.count(" | ") for row in rows}) == 1, heading


def test_a_cell_gives_the_range_only_when_the_repeats_differ_as_printed():
    """REQ-016-41."""
    close = [
        _run(summaries=[(1, 10, 10, 2.01)]),
        _run(repeat=1, summaries=[(1, 10, 10, 2.04)]),
    ]
    apart = [
        _run(summaries=[(1, 10, 10, 2.01)]),
        _run(repeat=1, summaries=[(1, 10, 10, 2.06)]),
    ]

    assert _cells(markdown(report(close)), "Cost", "Summary seconds") == ["2.0"]
    assert _cells(markdown(report(apart)), "Cost", "Summary seconds") == ["2.0 (2.0–2.1)"]


def test_large_numbers_are_printed_with_thousands_separators():
    """REQ-016-41."""
    rows = [
        _run(
            window=128_000,
            threshold=86_732,
            sent=(40_000, 60_500, 100),
            summaries=[(1, 12_345, 1_234, 1_234.56)],
        )
    ]

    text = markdown(report(rows))

    assert _tables(text)["Cost"][2] == (
        "| `compact` | 128,000 | 100,500 | 1 | 12,345 | 1,234 | 1,234.6 | – | – |"
    )


def test_only_the_groups_that_occur_get_a_column_in_a_fixed_order():
    """REQ-016-41."""
    rows = [
        _run(
            "b-arm",
            probes=[
                _probe(CORRECT, category="open_item", fate=DROPPED),
                _probe(CORRECT, category="artifact_id", fate=SUMMARISED, summaries=10),
                _probe(WRONG, category="artifact_id", fate=SUMMARISED, summaries=2),
            ],
        ),
        _run(
            "a-arm",
            probes=[
                _probe(CORRECT, category="constraint", fate=STUBBED),
                _probe(CORRECT, category="artifact_id", fate=KEPT),
                # A fact that was never stated has no category of recall and no fate.
                _probe(CORRECT, category="decision", **NEVER_STATED),
            ],
        ),
    ]

    tables = _tables(markdown(report(rows)))

    # The order of CATEGORIES, of the fates from kept to dropped, and of the numbers.
    assert tables["Recall by category"] == [
        "| Arm | Window | artifact_id | constraint | open_item |",
        "| --- | --- | --- | --- | --- |",
        "| `b-arm` | 2,000 | 50% | – | 100% |",
        "| `a-arm` | 2,000 | 100% | 100% | – |",
    ]
    assert tables["Recall by what became of the message"] == [
        "| Arm | Window | kept | stubbed | summarised | dropped | summaries: 2 | summaries: 10 |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
        "| `b-arm` | 2,000 | – | – | 50% | 100% | 0% | 100% |",
        "| `a-arm` | 2,000 | 100% | 100% | – | – | – | – |",
    ]


def test_break_even_is_printed_with_the_runs_that_got_there():
    """REQ-016-41."""
    base = _run(TODAY, sent=(100, 100, 100, 100, 100))
    other = _run(TODAY, conversation="other", sent=(100, 100, 100, 100, 100))
    quick = _run(sent=(0, 40, 60, 40, 40), summaries=[(1, 90, 10, 1.0)])
    never = _run(conversation="other", sent=(100, 40, 40, 40, 40), summaries=[(1, 450, 10, 1.0)])
    slow = _run(
        repeat=1, sent=(100, 100, 40, 40, 40), summaries=[(1, 40, 10, 1.0), (2, 30, 10, 1.0)]
    )

    one = markdown(report([base, quick]))
    more = markdown(report([base, other, quick, never, slow]))

    assert _cells(one, "Cost", "Break-even calls") == ["–", "2.0, 1 of 1 runs"]
    assert _cells(more, "Cost", "Break-even calls") == ["–", "2.5 (2.0–3.0), 2 of 3 runs"]
    # Two conversations once for the baseline; three runs over two repeats for the other arm.
    assert _cells(more, "Answers", "Runs") == ["2", "3"]
    assert _cells(more, "Answers", "Repeats") == ["1", "2"]


def test_the_baseline_and_an_unknown_window_are_named():
    """REQ-016-40, REQ-016-41."""
    rows = [
        _run(FULL, window=None, threshold=None, sent=(100, 200, 0)),
        _run(window=None, threshold=None, sent=(100, 100, 0), failures=["LLMProviderError: boom"]),
    ]

    text = markdown(report(rows, baseline=FULL))

    assert text.splitlines()[2] == "Runs: 2. Conversations: 1. Baseline: `full`."
    assert _cells(text, "Cost", "Against `full`") == ["100%", "67%"]
    assert _cells(text, "Answers", "Window") == ["unknown", "unknown"]
    assert text.splitlines()[-1] == (
        "- `compact` at unknown, summary calls: 1 × LLMProviderError: boom"
    )


def test_a_failure_is_printed_on_one_line():
    """REQ-016-41."""
    refused = 'LLMProviderError: {\n  "error": {\n    "message": "overloaded"\n  }\n}'
    rows = [
        _run(TODAY, errors=[refused, refused]),
        _run(failures=[CUT_OFF, "LLMProviderError: boom"], errors=[NO_JSON]),
    ]

    text = markdown(report(rows))

    assert text[text.index("## Failures") :].splitlines() == [
        "## Failures",
        "",
        # A reason ends at its second colon (REQ-016-39), here inside the provider's JSON.
        '- `today` at 2,000, probe calls: 2 × LLMProviderError: { "error"',
        f"- `compact` at 2,000, summary calls: 1 × {CUT_OFF}",
        "- `compact` at 2,000, summary calls: 1 × LLMProviderError: boom",
        f"- `compact` at 2,000, probe calls: 1 × {NO_JSON}",
    ]


def test_a_report_without_failures_or_runs_still_prints():
    """REQ-016-40."""
    clean = markdown(report([_run(TODAY)]))
    empty = markdown(report([]))

    assert "Failures" not in clean and "Failures" not in empty
    assert clean.endswith(" |\n") and empty.endswith(" |\n")
    assert empty.splitlines()[2] == "Runs: 0. Conversations: 0. Baseline: `today`."
    assert _tables(empty)["Recall by category"] == ["| Arm | Window |", "| --- | --- |"]
    assert [len(rows) for rows in _tables(empty).values()] == [0, 2, 2, 2, 2, 2, 2]
    assert _tables(clean)["Answers"][2] == "| `today` | 2,000 | 1 | 1 | – | – | – | – | – |"


def test_a_saved_report_prints_the_same():
    """REQ-016-40."""
    result = report(_pilot())

    assert markdown(json.loads(json.dumps(result))) == markdown(result)
