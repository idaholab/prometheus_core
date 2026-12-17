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

"""The compaction benchmark's replay runner (``evals/run_compaction.py``)."""

from __future__ import annotations

import asyncio
import copy
import json
import math
import re
from collections import Counter
from types import SimpleNamespace
from typing import Any, Dict, List, Optional, Tuple

import pytest
import yaml

import runtime_stub  # noqa: F401  (installs prometheus_api.agent stubs)

from prometheus_api.llm_client import (
    ChatResponse,
    ContextBudget,
    LLMProviderError,
    parse_finish_reason,
    parse_tool_calls,
)
from prometheus_api.llm_client.budget import THRESHOLD_FRACTION
from prometheus_api.llm_client.compaction_eval import BLANK_SUMMARY, ProbeError, Recording

from evals import record, run_compaction
from evals.record import Script
from evals.run_compaction import ARMS, Arm, run, run_arm, trimmed
from orchestrator import agent_loop, runtime
from test_agent_loop import reply, tool_call

# The temperature each material is run at, in the order of the script's turns.
RUNS = {"SS316": 550, "SS304": 500, "A709": 600, "IN617": 800, "IN718": 600, "H230": 700, "T91": 500, "HT9": 450}

SCRIPT: Dict[str, Any] = {
    "turns": [f"Run the thermal analysis of {material} at {celsius} C." for material, celsius in RUNS.items()],
    "probes": [
        *(
            {
                "id": f"peak-{material}",
                "category": "result_value",
                "question": f"What was the peak temperature of {material}?",
                "kind": "number",
                "unit": "K",
                "source": {
                    "tool": "analyze_thermal",
                    "where": {"material_id": material},
                    "result": "result.peak_temperature_k",
                },
            }
            for material in RUNS
        ),
        {
            # Only the result's table of values has it: a stub does not.
            "id": "life-SS316",
            "category": "result_value",
            "question": "What was the fatigue life of SS316?",
            "kind": "number",
            "source": {
                "tool": "analyze_thermal",
                "where": {"material_id": "SS316"},
                "result": "result.fatigue_life_cycles",
            },
        },
        {"id": "mesher", "category": "decision", "question": "Which mesher did the user choose?"},
    ],
    "follow_ups": [
        {
            # Only the transcript says what the IN617 run was at.
            "id": "hotter",
            "message": "Redo the IN617 run 50 C hotter.",
            "tool": "analyze_thermal",
            "arguments": {"material_id": "IN617", "temperature_c": 850},
        },
        {
            # The system prompt lists every artifact, whatever the transcript holds.
            "id": "plot",
            "message": "Plot the temperature field of the SS316 run.",
            "tool": "plot_result",
            "arguments": {
                "artifact_id": {
                    "source": {
                        "tool": "analyze_thermal",
                        "where": {"material_id": "SS316"},
                        "result": "artifacts.0.artifact_id",
                    }
                },
                "quantity": "temperature",
            },
        },
    ],
}

_PEAK = r"{material} at [\d.]+ C: peak temperature ([\d.]+) K"
_LINE = re.compile(r"[A-Z0-9]+ at [\d.]+ C: peak temperature [\d.]+ K")


def _text(messages: List[Dict[str, Any]]) -> str:
    return "\n".join(str(message.get("content") or "") for message in messages)


def _kind(messages: List[Dict[str, Any]], tools: Any) -> str:
    first, last = (str(messages[index].get("content") or "") for index in (0, -1))
    if first.startswith("You condense"):
        return "summary"
    for start, kind in (("[EVALUATION]", "probes"), ("Redo", "hotter"), ("Plot", "plot")):
        if last.startswith(start):
            return kind
    return "loop" if tools else "title"


class Model:
    """Stands in for the model of a benchmark run. It answers from what it is sent.

    - The loop's calls, while the conversation is recorded: one thermal run per turn.
    - A summary: the headline of every result in what it is given. On ``small`` it
      keeps the first one only, which makes that the poorer summariser.
    - A probe batch: the values the transcript states, ``null`` for the others. A
      fatigue life is in a result's table of values only, which a stub does not keep.
    - The follow-up "Redo the IN617 run 50 C hotter": the call, when the transcript
      still says what that run was at, and a question back when it does not.
    - The follow-up "Plot ...": the call, with the artifact the system prompt lists.

    ``calls`` lists what was asked: ``kind``, ``alias``, ``messages``, ``tools`` and
    the other keyword arguments. A kind in *failing* is refused by the provider, and
    the call numbered *breaks_at* raises something no provider raises.
    """

    def __init__(self, failing: Tuple[str, ...] = (), breaks_at: Optional[int] = None):
        self.calls: List[Dict[str, Any]] = []
        self.failing = failing
        self.breaks_at = breaks_at
        self.opened = self.closed = 0

    async def __aenter__(self) -> "Model":
        self.opened += 1
        return self

    async def __aexit__(self, *args: Any) -> None:
        self.closed += 1

    def kinds(self) -> Dict[str, int]:
        return dict(Counter(call["kind"] for call in self.calls))

    def _answer(self, kind: str, messages: List[Dict[str, Any]], alias: str) -> Any:
        last = str(messages[-1].get("content") or "")
        transcript = messages[1:-1]
        if kind == "summary":
            lines = list(dict.fromkeys(_LINE.findall(last)))
            kept = lines[:1] if alias == "small" else lines
            return reply("## Goal\nScreen the alloys.\n## Results\n" + "\n".join(kept))
        if kind == "probes":
            answers: Dict[str, Optional[str]] = {}
            for name in re.findall(r"^- ([\w-]+):", last, flags=re.M):
                quantity, _, material = name.partition("-")
                answers[name] = None
                if quantity == "peak":
                    peak = re.search(_PEAK.format(material=material), _text(transcript))
                    answers[name] = f"{peak.group(1)} K" if peak else None
                for message in transcript if quantity == "life" else []:
                    content = str(message.get("content") or "")
                    life = re.search(r'fatigue_life_cycles\\": (\d+)', content)
                    if f"{material} at" in content and life:
                        answers[name] = life.group(1)
            return reply(json.dumps(answers))
        if kind == "hotter":
            ran_at = re.search(r"IN617 at ([\d.]+) C", _text(transcript))
            if ran_at is None:
                return reply("Which temperature was that run at?")
            arguments = {"material_id": "IN617", "temperature_c": float(ran_at.group(1)) + 50}
            return reply(calls=[tool_call("analyze_thermal", arguments, "f1")])
        if kind == "plot":
            artifact = re.search(r"(art-[0-9a-f]{10}): thermal_SS316", str(messages[0]["content"]))
            arguments = {"artifact_id": artifact.group(1), "quantity": "temperature"}
            return reply(calls=[tool_call("plot_result", arguments, "f2")])
        if kind == "title":
            return reply("Alloy screening")
        if messages[-1]["role"] == "user":
            material = re.search(r"analysis of (\w+) at", last).group(1)
            arguments = {"material_id": material, "temperature_c": RUNS[material]}
            return reply(calls=[tool_call("analyze_thermal", arguments, f"c-{material}")])
        return reply("Done: " + json.loads(last)["summary"])

    async def chat(
        self, messages: Any, model: Any = None, trace_tags: Any = None, *, tools: Any = None, **kwargs: Any
    ) -> ChatResponse:
        if isinstance(messages, str):
            messages = [{"role": "user", "content": messages}]
        kind = _kind(messages, tools)
        self.calls.append(
            {"kind": kind, "alias": str(model), "messages": copy.deepcopy(messages), "tools": tools, **kwargs}
        )
        if len(self.calls) == self.breaks_at:
            raise RuntimeError("the benchmark was interrupted")
        if kind in self.failing:
            raise LLMProviderError(f"the {kind} call was refused", status_code=529, detail="overloaded")
        raw = self._answer(kind, messages, str(model))
        return ChatResponse(
            text=raw["choices"][0]["message"].get("content") or "",
            model_alias=str(model),
            provider_model="fake-1",
            usage=None,
            raw=raw,
            tool_calls=parse_tool_calls(raw),
            finish_reason=parse_finish_reason(raw),
        )


def _script(name: str = "screening", **changes: Any) -> Script:
    return Script.from_dict(name, {**copy.deepcopy(SCRIPT), **changes})


def _window(threshold: int) -> int:
    """A context window whose compaction threshold is about *threshold* tokens."""
    return math.ceil(threshold / THRESHOLD_FRACTION) + agent_loop.MAX_OUTPUT_TOKENS


@pytest.fixture(scope="module")
def recorded() -> Tuple[Script, Recording]:
    """The script's conversation, recorded once for the module."""
    script = _script()
    return script, asyncio.run(record.record(script, Model()))


@pytest.fixture(scope="module")
def windows(recorded) -> Tuple[int, int]:
    """Two windows, set by the size of the recording and not by the loop's prompt.

    ``tight``: its threshold is 1,900 tokens above what no compaction removes (the
    system prompt and the tools). One result is about 1,200 tokens and its stub about
    150, so the stubs of eight runs do not fit and a summary is needed. ``roomy``: its
    threshold is 700 tokens below the whole conversation, so the last list alone is
    over it and stubs are enough.
    """
    calls = recorded[1].loop_calls()
    sizes = ContextBudget(window=None)
    floor = sizes.estimate(calls[0].messages[:1], tools=calls[0].tools)
    whole = sizes.estimate(calls[-1].after(), tools=calls[-1].tools)
    return _window(floor + 1_900), _window(whole - 700)


@pytest.fixture(scope="module")
def benchmark(recorded, windows) -> Any:
    """Every arm at both windows, once: the rows by arm and window, and the model."""
    model = Model()
    seen: List[Dict[str, Any]] = []
    rows = asyncio.run(run([recorded], model, windows=windows, repeats=1, on_row=seen.append))
    return SimpleNamespace(rows=rows, seen=seen, model=model, by={(row["arm"], row["window"]): row for row in rows})


def _arm(name: str) -> Arm:
    return next(arm for arm in ARMS if arm.name == name)


def _one(recorded: Tuple[Script, Recording], name: str, window: int, model: Model, **kwargs: Any) -> Dict[str, Any]:
    """One run of one arm over the recorded conversation."""
    script, recording = recorded
    facts, follow_ups = asyncio.run(record.check(script, recording))
    return asyncio.run(run_arm(_arm(name), recording.loop_calls(), facts, follow_ups, model, window=window, **kwargs))


def _verdicts(row: Dict[str, Any]) -> Dict[str, str]:
    return {probe["id"]: probe["verdict"] for probe in row["probes"]}


def _missing(row: Dict[str, Any]) -> List[str]:
    return [name for name, verdict in _verdicts(row).items() if verdict != "correct"]


def _events(row: Dict[str, Any]) -> Dict[str, int]:
    return dict(Counter(step["event"] for step in row["steps"] if step["event"]))


def _fates(row: Dict[str, Any]) -> Dict[str, Optional[str]]:
    return {probe["id"]: probe["fate"] for probe in row["probes"]}


# --- the arms ------------------------------------------------------------------------


def test_the_arms_are_the_strategies_and_who_writes_the_summary():
    assert [(arm.name, arm.strategy, arm.alias, arm.blank) for arm in ARMS] == [
        ("full", "full", "medium", False),
        ("today", "today", "medium", False),
        ("stubs", "stubs", "medium", False),
        ("compact", "compact", "medium", False),
        ("compact-small", "compact", "small", False),
        ("tail-only", "tail-only", "medium", False),
        ("damaged", "compact", "medium", True),
    ]
    # ``compact`` is what a turn does: the loop's own alias writes its summaries.
    assert _arm("compact").alias == agent_loop._ContextKeeper(None).compactor.model == record.LOOP_ALIAS
    assert (run_compaction.WINDOWS, run_compaction.REPEATS) == ((16_000, 32_000, 64_000), 3)


# --- what the loop keeps today -------------------------------------------------------


def _list(roles: str) -> List[Dict[str, Any]]:
    """A message list from one letter per message: system, user, assistant, tool."""
    names = {"s": "system", "u": "user", "a": "assistant", "t": "tool"}
    return [{"role": names[letter], "content": f"{index}"} for index, letter in enumerate(roles)]


@pytest.fixture
def limit_of_six(monkeypatch):
    monkeypatch.setattr(agent_loop, "MAX_TRANSCRIPT_MESSAGES", 6)


def test_a_list_within_the_limit_is_kept_whole(limit_of_six):
    assert trimmed(_list("s")) == [0]
    assert trimmed(_list("su")) == [0, 1]
    assert trimmed(_list("suauau")) == [0, 1, 2, 3, 4, 5]
    assert trimmed(_list("suatat")) == [0, 1, 2, 3, 4, 5]
    # Six messages of the transcript: the system prompt does not count.
    assert trimmed(_list("suauatu")) == [0, 1, 2, 3, 4, 5, 6]


def test_a_list_over_the_limit_starts_at_a_user_message(limit_of_six):
    # Nine messages: the newest six start with an assistant message, so one more goes.
    assert trimmed(_list("suauauauau")) == [0, 5, 6, 7, 8, 9]
    # The system prompt is kept whatever is cut.
    assert trimmed(_list("suauauauau"))[0] == 0


def test_the_real_limit_is_the_loops(recorded):
    transcript = recorded[1].transcript()

    assert len(transcript) == 33 <= agent_loop.MAX_TRANSCRIPT_MESSAGES
    assert trimmed(transcript) == list(range(33))


def test_a_cut_made_earlier_stays(limit_of_six):
    # Before the call that message 8 answers, seven messages were over the limit and
    # the first exchange went. The task then grew past the limit with no user message
    # to cut at: nothing more goes, and the first exchange does not come back.
    messages = _list("suauatatatat")

    assert trimmed(messages) == [0, 3, 4, 5, 6, 7, 8, 9, 10, 11]
    # One trim of the whole list would keep everything: it finds no user message.
    assert agent_loop.trim_transcript(messages[1:]) == messages[1:]


def test_a_list_that_waits_for_the_user_is_trimmed_with_the_next_message(limit_of_six):
    # Six messages are within the limit; the user's next message makes seven.
    assert trimmed(_list("suauaua")) == [0, 3, 4, 5, 6]
    # The same list while the loop still works on it keeps all six.
    assert trimmed(_list("suauaut")) == [0, 1, 2, 3, 4, 5, 6]


def test_a_task_longer_than_the_limit_is_gone_at_the_next_user_message(limit_of_six):
    # While it runs, there is no user message to cut at.
    assert trimmed(_list("suatatat")) == [0, 1, 2, 3, 4, 5, 6, 7]
    # Once it has answered, the next user message is the only one in the newest six.
    assert trimmed(_list("suatatata")) == [0]


# --- one arm -------------------------------------------------------------------------


def test_the_two_windows_are_one_that_needs_a_summary_and_one_that_does_not(benchmark, windows):
    tight, roomy = windows

    assert _events(benchmark.by["compact", tight]) == {"stubs": 6, "summary": 1}
    assert _events(benchmark.by["compact", roomy]) == {"stubs": 1}
    for window in windows:
        budget = ContextBudget(window=window, reserve_output=agent_loop.MAX_OUTPUT_TOKENS)
        assert {row["threshold"] for row in benchmark.rows if row["window"] == window} == {budget.threshold}
    # The model's answer is reserved, as the loop reserves it.
    assert benchmark.by["full", tight]["threshold"] == int((tight - 4096) * 0.7)


def test_full_keeps_everything_and_answers_everything(benchmark, windows):
    for window in windows:
        row = benchmark.by["full", window]
        assert (row["arm"], row["strategy"], row["conversation"], row["repeat"]) == ("full", "full", "screening", 0)
        assert _missing(row) == [] and len(row["probes"]) == 10
        assert row["follow_ups"] == {"hotter": "correct", "plot": "correct"}
        assert set(_fates(row).values()) == {"kept", None} and _fates(row)["mesher"] is None
        assert all(step["tokens_sent"] == step["tokens_full"] for step in row["steps"])
        assert (_events(row), row["summary_calls"], row["compactions"], row["failures"], row["errors"]) == (
            {},
            [],
            [],
            [],
            [],
        )
        assert len(row["steps"]) == 17


def test_today_is_full_while_the_conversation_is_within_the_loops_limit(benchmark, windows):
    for window in windows:
        today = benchmark.by["today", window]
        assert (today["arm"], today["strategy"]) == ("today", "today")
        assert {**today, "arm": "full", "strategy": "full"} == benchmark.by["full", window]


def test_today_drops_what_the_loop_trims(recorded, windows, monkeypatch):
    # Two runs of four messages each: the loop keeps the newest two at most.
    monkeypatch.setattr(agent_loop, "MAX_TRANSCRIPT_MESSAGES", 8)

    row = _one(recorded, "today", windows[0], Model())

    assert _missing(row) == [f"peak-{name}" for name in ("SS316", "SS304", "A709", "IN617", "IN718", "H230", "T91")] + [
        "life-SS316"
    ]
    assert _fates(row)["peak-SS316"] == "dropped" and _fates(row)["peak-HT9"] == "kept"
    assert row["follow_ups"] == {"hotter": "no_call", "plot": "correct"}
    # Nothing is compacted, and a list is never more than the system prompt and 8 messages.
    assert (_events(row), row["summary_calls"]) == ({}, [])
    assert row["steps"][-1]["tokens_sent"] < row["steps"][3]["tokens_full"]


EXPECTED = [
    # arm, window, the probes not answered correctly, the follow-up, the events
    ("stubs", "tight", ["life-SS316"], "correct", {"stubs": 7}),
    ("compact", "tight", ["life-SS316"], "correct", {"stubs": 6, "summary": 1}),
    (
        "compact-small",
        "tight",
        ["peak-SS304", "peak-A709", "peak-IN617", "life-SS316"],
        "no_call",
        {"stubs": 6, "summary": 1},
    ),
    (
        "tail-only",
        "tight",
        ["peak-SS316", "peak-SS304", "peak-A709", "peak-IN617", "peak-IN718", "peak-H230", "life-SS316"],
        "no_call",
        {"dropped": 7},
    ),
    (
        "damaged",
        "tight",
        ["peak-SS316", "peak-SS304", "peak-A709", "peak-IN617", "life-SS316"],
        "no_call",
        {"stubs": 6, "summary": 1},
    ),
    ("stubs", "roomy", ["life-SS316"], "correct", {"stubs": 1}),
    ("compact", "roomy", ["life-SS316"], "correct", {"stubs": 1}),
    ("compact-small", "roomy", ["life-SS316"], "correct", {"stubs": 1}),
    (
        "tail-only",
        "roomy",
        ["peak-SS316", "peak-SS304", "peak-A709", "peak-IN617", "life-SS316"],
        "no_call",
        {"dropped": 1},
    ),
    ("damaged", "roomy", ["life-SS316"], "correct", {"stubs": 1}),
]


@pytest.mark.parametrize(("arm", "window", "missing", "hotter", "events"), EXPECTED, ids=lambda value: str(value)[:24])
def test_an_arm_answers_from_what_it_keeps(benchmark, windows, arm, window, missing, hotter, events):
    row = benchmark.by[arm, windows[("tight", "roomy").index(window)]]

    assert _missing(row) == missing
    assert all(verdict == "missing" for name, verdict in _verdicts(row).items() if name in missing)
    # The artifact is in the system prompt, which no arm touches.
    assert row["follow_ups"] == {"hotter": hotter, "plot": "correct"}
    assert _events(row) == events
    assert row["steps"][-1]["tokens_sent"] < row["steps"][-1]["tokens_full"]
    # The model answers from the words in front of it: a fact is right when it is there.
    for probe in row["probes"]:
        assert (probe["verdict"] == "correct") == (probe["survives"] or not probe["stated"]), probe


def test_what_became_of_each_fact_is_in_the_row(benchmark, windows):
    tight, roomy = windows
    peaks = [f"peak-{material}" for material in RUNS]

    assert [_fates(benchmark.by["stubs", tight])[name] for name in peaks] == [*["stubbed"] * 7, "kept"]
    assert [_fates(benchmark.by["compact", tight])[name] for name in peaks] == [
        *["summarised"] * 5,
        *["stubbed"] * 2,
        "kept",
    ]
    assert [_fates(benchmark.by["tail-only", tight])[name] for name in peaks] == [*["dropped"] * 7, "kept"]
    # The tail is half of what the system prompt, the tools and a summary leave: three runs.
    assert [_fates(benchmark.by["compact", roomy])[name] for name in peaks] == [*["stubbed"] * 5, *["kept"] * 3]
    summarised = [probe["summaries"] for probe in benchmark.by["compact", tight]["probes"]]
    assert summarised == [1, 1, 1, 1, 1, 0, 0, 0, 1, 0]


def test_the_summary_is_written_by_the_arms_alias(recorded, windows):
    tight = windows[0]
    for name, alias in (("compact", "medium"), ("compact-small", "small")):
        model = Model()

        row = _one(recorded, name, tight, model)

        summaries = [call for call in model.calls if call["kind"] == "summary"]
        assert [call["alias"] for call in summaries] == [alias]
        # A summary call offers no tools, and its output limit is the compactor's, as the loop's.
        assert (summaries[0]["tools"], summaries[0]["tool_choice"]) == (None, None)
        assert set(summaries[0]) == {"kind", "alias", "messages", "tools", "tool_choice", "max_tokens"}
        assert len(row["summary_calls"]) == 1 and row["summary_calls"][0]["error"] is None
        assert row["summary_calls"][0]["prompt_tokens"] > row["summary_calls"][0]["reply_tokens"] > 0
        assert row["compactions"][4][0] > row["compactions"][4][1]


def test_the_damaged_arm_asks_no_model_for_its_summary(recorded, windows):
    model = Model()

    row = _one(recorded, "damaged", windows[0], model)

    assert model.kinds() == {"probes": 1, "hotter": 1, "plot": 1}
    # The summary is counted like any other, and it is the one that says nothing.
    assert len(row["summary_calls"]) == 1
    context = model.calls[0]["messages"]
    assert sum(BLANK_SUMMARY in str(message["content"]) for message in context) == 1
    assert (row["arm"], row["strategy"]) == ("damaged", "compact")


def test_the_compactor_is_the_loops_own(recorded, windows):
    model = Model()

    _one(recorded, "stubs", windows[0], model)

    context = model.calls[0]["messages"][:-1]
    first = next(message for message in context if message["role"] == "tool")
    # The loop's description of a result (``agent_loop.describe_result``) ...
    assert first["content"].startswith("[analyze_thermal] succeeded → artifacts art-")
    assert '"SS316 at 550 C: peak temperature 898.9 K, maximum stress 106.1 MPa."' in first["content"]
    # ... and its tail, which reaches back to the user's newest request.
    assert [message["role"] for message in context[-4:]] == ["user", "assistant", "tool", "assistant"]
    assert context[-4]["content"] == "Run the thermal analysis of HT9 at 450 C."
    assert json.loads(context[-2]["content"])["status"] == "succeeded"


def test_the_model_is_asked_as_the_loop_asks_it(recorded, windows):
    model = Model()
    tools = recorded[1].loop_calls()[-1].tools

    _one(recorded, "full", windows[0], model)

    probes, hotter, plot = model.calls
    assert [call["kind"] for call in model.calls] == ["probes", "hotter", "plot"]
    for call in model.calls:
        assert (call["alias"], call["max_tokens"]) == ("medium", agent_loop.MAX_OUTPUT_TOKENS)
        assert call["tools"] == tools and len(tools) == 10
        # What the arm kept, then the one question.
        assert call["messages"][:-1] == recorded[1].transcript()
    assert (probes["tool_choice"], hotter["tool_choice"], plot["tool_choice"]) == ("none", "auto", "auto")
    assert hotter["messages"][-1] == {"role": "user", "content": "Redo the IN617 run 50 C hotter."}
    assert "- peak-SS316: What was the peak temperature of SS316?" in probes["messages"][-1]["content"]


def test_a_refused_probe_call_leaves_the_probes_unanswered(recorded, windows):
    row = _one(recorded, "full", windows[0], Model(failing=("probes",)))

    assert set(_verdicts(row).values()) == {"unanswered"}
    assert row["errors"] == ["LLMProviderError: the probes call was refused"]
    assert row["follow_ups"] == {"hotter": "correct", "plot": "correct"}


def test_a_refused_follow_up_call_is_not_graded(recorded, windows):
    row = _one(recorded, "full", windows[0], Model(failing=("hotter",)))

    assert row["follow_ups"] == {"plot": "correct"}
    assert row["errors"] == ["Follow-up call: LLMProviderError: the hotter call was refused"]
    assert _missing(row) == []


def test_refused_calls_are_all_listed(recorded, windows):
    row = _one(recorded, "full", windows[0], Model(failing=("probes", "hotter", "plot")))

    assert row["follow_ups"] == {}
    assert row["errors"] == [
        "LLMProviderError: the probes call was refused",
        "Follow-up call: LLMProviderError: the hotter call was refused",
        "Follow-up call: LLMProviderError: the plot call was refused",
    ]


def test_a_refused_summary_is_a_failure_of_the_run_not_of_the_benchmark(recorded, windows):
    row = _one(recorded, "compact", windows[0], Model(failing=("summary",)))

    # A summary is needed whenever a new result arrives, and the stubs of the turn before
    # it are enough once that turn is over: the two failures in a row are the last two.
    assert _events(row) == {"stubs": 6, "failed": 4}
    assert [step["event"] for step in row["steps"]][-6:] == ["failed", "stubs", "failed", "stubs", "failed", "failed"]
    assert row["failures"] == ["LLMProviderError: the summary call was refused"] * 4
    assert [call["error"] for call in row["summary_calls"]] == ["LLMProviderError: the summary call was refused"] * 4
    assert _missing(row) == ["life-SS316"]


def test_a_run_names_its_conversation_and_repeat(recorded, windows):
    row = _one(recorded, "full", windows[0], Model(), conversation="screening", repeat=2)
    unnamed = _one(recorded, "full", windows[0], Model())

    assert (row["conversation"], row["repeat"], row["window"]) == ("screening", 2, windows[0])
    assert (unnamed["conversation"], unnamed["repeat"]) == ("", 0)


# --- every arm, window and repeat ----------------------------------------------------


def test_every_arm_runs_at_every_window(benchmark, windows):
    assert [(row["arm"], row["window"]) for row in benchmark.rows] == [
        (arm.name, window) for window in windows for arm in ARMS
    ]
    assert {(row["conversation"], row["repeat"]) for row in benchmark.rows} == {("screening", 0)}
    # Each row is handed over as it finishes.
    assert benchmark.seen == benchmark.rows


def test_arms_that_leave_the_same_context_share_their_answers(benchmark, windows):
    tight, roomy = windows

    # Tight: full and today are one context, the other five differ. Roomy: full and
    # today are the one already asked, the four that only stub are one, tail-only another.
    assert benchmark.model.kinds() == {"probes": 8, "hotter": 8, "plot": 8, "summary": 2}
    same = [benchmark.by[name, roomy] for name in ("stubs", "compact", "compact-small", "damaged")]
    assert all({**row, "arm": "stubs", "strategy": "stubs"} == same[0] for row in same)
    # The summaries are each arm's own.
    assert [call["alias"] for call in benchmark.model.calls if call["kind"] == "summary"] == ["medium", "small"]
    assert [len(benchmark.by[name, tight]["summary_calls"]) for name in ("compact", "compact-small", "damaged")] == [
        1,
        1,
        1,
    ]


def test_every_repeat_and_every_conversation_asks_again(recorded, windows):
    script, recording = recorded
    model = Model()
    arms = [_arm("full"), _arm("today")]
    conversations = [(script, recording), (_script("second"), recording)]

    rows = asyncio.run(run(conversations, model, windows=windows, repeats=2, arms=arms))

    assert [(row["repeat"], row["conversation"], row["window"], row["arm"]) for row in rows] == [
        (repeat, name, window, arm)
        for repeat in (0, 1)
        for name in ("screening", "second")
        for window in windows
        for arm in ("full", "today")
    ]
    # One context per conversation and repeat: four arms and windows share its answers.
    assert model.kinds() == {"probes": 4, "hotter": 4, "plot": 4}


def test_the_defaults_are_every_arm_at_three_windows_three_times(recorded, monkeypatch):
    asked: List[Tuple[str, int, int]] = []

    async def one(arm, calls, facts, follow_ups, llm, *, window, conversation, repeat, answered):
        asked.append((arm.name, window, repeat))
        assert (conversation, len(calls), len(facts), len(follow_ups)) == ("screening", 16, 10, 2)
        return {"arm": arm.name}

    monkeypatch.setattr(run_compaction, "run_arm", one)

    rows = asyncio.run(run([recorded], Model()))

    windows = (16_000, 32_000, 64_000)
    assert asked == [(arm.name, window, repeat) for repeat in range(3) for window in windows for arm in ARMS]
    assert len(rows) == 63


def test_nothing_is_asked_when_a_script_does_not_bind_to_its_recording(recorded):
    script, recording = recorded
    lost = {**SCRIPT["probes"][0], "source": {"tool": "run_temperature_sweep", "result": "summary"}}
    model = Model()

    with pytest.raises(ProbeError, match="the transcript has 0 calls of 'run_temperature_sweep'"):
        asyncio.run(run([(script, recording), (_script("second", probes=[lost]), recording)], model))

    assert model.calls == []


# --- the command ---------------------------------------------------------------------


@pytest.fixture
def command(recorded, windows, monkeypatch, tmp_path):
    """``main`` with a model in place of the profile's, and the recording where it looks."""
    model = Model()
    monkeypatch.setattr(runtime, "create_llm", lambda: model)
    monkeypatch.setattr(run_compaction, "RECORDINGS", tmp_path / "recordings")
    script = tmp_path / "screening.yaml"
    script.write_text(yaml.safe_dump(SCRIPT), encoding="utf-8")
    (tmp_path / "recordings").mkdir()
    recorded[1].save(tmp_path / "recordings" / "screening.json.gz")
    out = tmp_path / "runs" / "pilot"

    def run_it(*args: str) -> int:
        return run_compaction.main([str(script), "--out", str(out), *args])

    run_it.model, run_it.out, run_it.script, run_it.tight = model, out, script, str(windows[0])
    return run_it


def _lines(path: Any) -> List[Dict[str, Any]]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


def test_the_command_writes_the_rows_and_the_report(command, capsys):
    assert command("--windows", command.tight, "--repeats", "2", "--arms", "full", "compact") == 0

    rows = _lines(command.out / "rows.jsonl")
    assert [(row["repeat"], row["arm"], row["window"]) for row in rows] == [
        (0, "full", int(command.tight)),
        (0, "compact", int(command.tight)),
        (1, "full", int(command.tight)),
        (1, "compact", int(command.tight)),
    ]
    result = json.loads((command.out / "report.json").read_text(encoding="utf-8"))
    assert (result["baseline"], result["conversations"], result["runs"]) == ("today", ["screening"], rows)
    assert [(arm["arm"], arm["runs"], arm["repeats"]) for arm in result["arms"]] == [("full", 2, 2), ("compact", 2, 2)]
    assert [arm["recall"]["mean"] for arm in result["arms"]] == [1.0, 8 / 9]
    captured = capsys.readouterr()
    assert captured.out == (command.out / "report.md").read_text(encoding="utf-8")
    assert captured.out.startswith("# Compaction benchmark\n\nRuns: 4. Conversations: 1. Baseline: `today`.\n")
    assert captured.err.splitlines() == [
        f"screening, repeat 0, window {command.tight}, full: 10 of 10 probes correct",
        f"screening, repeat 0, window {command.tight}, compact: 9 of 10 probes correct",
        f"screening, repeat 1, window {command.tight}, full: 10 of 10 probes correct",
        f"screening, repeat 1, window {command.tight}, compact: 9 of 10 probes correct",
    ]
    # One client for the whole run, closed when it is over.
    assert (command.model.opened, command.model.closed) == (1, 1)


def test_the_command_runs_every_arm_at_the_default_windows(command, monkeypatch, capsys):
    monkeypatch.setattr(run_compaction, "WINDOWS", (9_000, 20_000))

    assert command("--repeats", "1") == 0

    rows = _lines(command.out / "rows.jsonl")
    assert [(row["arm"], row["window"]) for row in rows] == [
        (arm.name, window) for window in (9_000, 20_000) for arm in ARMS
    ]


def test_the_command_takes_several_scripts_and_windows(command, recorded, windows, tmp_path, capsys):
    second = tmp_path / "second.yaml"
    second.write_text(yaml.safe_dump(SCRIPT), encoding="utf-8")
    recorded[1].save(tmp_path / "recordings" / "second.json.gz")
    tight, roomy = map(str, windows)
    args = [str(command.script), str(second), "--out", str(command.out)]

    assert run_compaction.main([*args, "--arms", "full", "--repeats", "1", "--windows", tight, roomy]) == 0

    rows = _lines(command.out / "rows.jsonl")
    assert [(row["conversation"], row["window"]) for row in rows] == [
        (name, window) for name in ("screening", "second") for window in windows
    ]
    result = json.loads((command.out / "report.json").read_text(encoding="utf-8"))
    assert result["conversations"] == ["screening", "second"]


def test_the_command_repeats_as_often_as_the_default_says(command, monkeypatch, capsys):
    monkeypatch.setattr(run_compaction, "REPEATS", 2)

    assert command("--arms", "full", "--windows", command.tight) == 0

    assert [row["repeat"] for row in _lines(command.out / "rows.jsonl")] == [0, 1]


def test_the_command_needs_a_directory_for_its_run(command, capsys):
    with pytest.raises(SystemExit):
        run_compaction.main([str(command.script)])

    assert "the following arguments are required: --out" in capsys.readouterr().err
    assert command.model.opened == 0


def test_the_command_reads_its_recordings_where_it_is_told(command, tmp_path, capsys):
    elsewhere = tmp_path / "elsewhere"
    (tmp_path / "recordings").rename(elsewhere)

    assert command("--arms", "full", "--repeats", "1") == 1
    assert "No such file or directory" in capsys.readouterr().err
    assert command("--arms", "full", "--repeats", "1", "--windows", command.tight, "--recordings", str(elsewhere)) == 0
    assert len(_lines(command.out / "rows.jsonl")) == 1


def test_the_command_never_writes_over_an_earlier_run(command, capsys):
    assert command("--arms", "full", "--repeats", "1", "--windows", command.tight) == 0
    kept = (command.out / "rows.jsonl").read_bytes()
    capsys.readouterr()

    assert command("--arms", "full", "--repeats", "1", "--windows", command.tight) == 1

    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err == f"{command.out / 'rows.jsonl'} holds an earlier run; give this one a directory of its own\n"
    assert (command.out / "rows.jsonl").read_bytes() == kept
    assert (command.model.opened, command.model.closed) == (1, 1)


@pytest.mark.parametrize(
    ("text", "problem"),
    [("turns: [", "while parsing a flow"), ("turns: []\n", "screening: a script needs a list of turns")],
    ids=["not yaml", "no turns"],
)
def test_a_script_that_cannot_be_read_stops_the_command(command, capsys, text, problem):
    command.script.write_text(text, encoding="utf-8")

    assert command() == 1

    captured = capsys.readouterr()
    assert captured.out == "" and problem in captured.err
    assert command.model.opened == 0 and not command.out.exists()


def test_a_script_of_other_turns_stops_the_command_before_any_model_call(command, capsys):
    command.script.write_text(yaml.safe_dump({**SCRIPT, "rows": 59}), encoding="utf-8")

    assert command() == 1

    assert capsys.readouterr().err == (
        "screening: the recording is of other turns than the script's; record it again\n"
    )
    assert command.model.calls == [] and not (command.out / "rows.jsonl").exists()
    assert not (command.out / "report.json").exists()


def test_a_run_that_stops_keeps_the_rows_it_has_paid_for(command, capsys):
    # full: three calls. compact: a summary, then its probes.
    command.model.breaks_at = 5

    with pytest.raises(RuntimeError, match="the benchmark was interrupted"):
        command("--arms", "full", "compact", "--repeats", "1", "--windows", command.tight)

    assert [row["arm"] for row in _lines(command.out / "rows.jsonl")] == ["full"]
    assert not (command.out / "report.json").exists() and not (command.out / "report.md").exists()
    assert (command.model.opened, command.model.closed) == (1, 1)


def test_an_unknown_arm_is_refused(command, capsys):
    with pytest.raises(SystemExit):
        command("--arms", "best")

    assert "invalid choice: 'best'" in capsys.readouterr().err
