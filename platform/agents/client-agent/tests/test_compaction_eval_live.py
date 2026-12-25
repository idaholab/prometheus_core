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

"""The compaction benchmark's live runner (``evals/run_live.py``)."""

from __future__ import annotations

import asyncio
import json
from dataclasses import replace
from types import SimpleNamespace
from typing import Any, Dict, List, Optional

import pytest
import yaml

import runtime_stub  # noqa: F401  (installs prometheus_api.agent stubs)

from prometheus_api.llm_client import ChatResponse

from evals import run_live
from evals.record import Script
from orchestrator import agent_loop, runtime
from test_compaction_eval_record import Deployed
from test_compaction_eval_run import RUNS, SCRIPT, Model, _script, _window

IDS = [probe["id"] for probe in SCRIPT["probes"]]


class LiveModel(Deployed, Model):
    """The runner tests' model as a deployment's: it answers from what it is sent,
    has a context window and reports what each request took."""

    def __init__(self, window: Optional[int] = None, **kwargs: Any):
        super().__init__(**kwargs)
        self.window = window


def _arm(arm: str, script: Optional[Script] = None, model: Optional[LiveModel] = None, **kwargs: Any) -> Dict[str, Any]:
    return asyncio.run(run_live.run_arm(arm, script or _script(), model or LiveModel(), **kwargs))


def _verdicts(row: Dict[str, Any]) -> Dict[str, str]:
    return {probe["id"]: probe["verdict"] for probe in row["probes"]}


@pytest.fixture(scope="module")
def live() -> Any:
    """The conversation once without compaction and once with a trigger that its
    stubs alone cannot stay under: 1,400 tokens above the system prompt and the tools,
    where one result takes about 1,200 and its stub about 110."""
    off_model, on_model = LiveModel(), LiveModel()
    off = _arm("off", model=off_model)
    threshold = off["prompt_tokens"][0] + 1_400
    on = _arm("on", model=on_model, threshold_tokens=threshold)
    return SimpleNamespace(off=off, on=on, off_model=off_model, on_model=on_model, threshold=threshold)


# --- one arm -------------------------------------------------------------------------


def test_without_compaction_every_request_is_longer_than_the_last(live):
    row = live.off

    assert (row["conversation"], row["arm"], row["repeat"], row["threshold_tokens"]) == ("screening", "off", 0, None)
    assert (row["turns"], row["turns_done"], row["stopped"]) == (8, 8, None)
    assert row["loop_calls"] == 16 and row["prompt_tokens"] == sorted(row["prompt_tokens"])
    assert (row["summaries"], row["summary_tokens"], row["generation"]) == (0, 0, 0)
    # Nothing measures the provider's count without compaction.
    assert row["calibration"] is None
    # Every message is still stored: nothing was compacted and the limit is 80.
    assert row["messages"] == row["stored_messages"] == 32
    assert row["completion_tokens"] == 16 * 5
    assert (row["failed_calls"], row["unbound"], row["errors"]) == ([], [], [])
    assert _verdicts(row) == dict.fromkeys(IDS, "correct")
    assert [probe["category"] for probe in row["probes"]] == [probe["category"] for probe in SCRIPT["probes"]]
    assert row["follow_ups"] == {"hotter": "correct", "plot": "correct"}
    # The title, two calls of the loop for each of the eight turns, then the questions.
    assert live.off_model.kinds() == {"title": 1, "loop": 16, "probes": 1, "hotter": 1, "plot": 1}


def test_with_compaction_the_requests_stay_near_the_threshold(live):
    row = live.on

    assert (row["arm"], row["threshold_tokens"], row["turns_done"], row["stopped"]) == ("on", live.threshold, 8, None)
    assert row["loop_calls"] == 16
    assert row["summaries"] == live.on_model.kinds()["summary"] >= 1
    assert row["generation"] >= row["summaries"] and row["summary_tokens"] > 0
    # The test model reports the loop's own estimate as its usage: a ratio of one.
    assert row["calibration"] == 1.0
    assert row["messages"] == 32 > row["stored_messages"]
    assert max(row["prompt_tokens"]) < max(live.off["prompt_tokens"]) / 2
    assert row["prompt_tokens"] != sorted(row["prompt_tokens"])
    # The summary is the compactor's own call, on the loop's alias.
    assert {call["alias"] for call in live.on_model.calls if call["kind"] == "summary"} == {"medium"}


def test_the_answers_come_from_what_the_arm_left(live):
    # Every fact is read from the conversation in full, whatever was stubbed since.
    assert live.on["unbound"] == []
    # A fatigue life is in a result's table of values only, which a stub does not keep.
    assert _verdicts(live.on) == {**dict.fromkeys(IDS, "correct"), "life-SS316": "missing"}
    assert live.on["follow_ups"] == {"hotter": "correct", "plot": "correct"}
    assert live.on["context_tokens"] < live.off["context_tokens"]
    # The system prompt and four messages for each of the eight runs.
    assert live.on["context_messages"] < live.off["context_messages"] == 33
    asked = next(call for call in live.on_model.calls if call["kind"] == "probes")
    # Asked as the loop calls its model, with the summary where the old turns were.
    assert (asked["alias"], asked["max_tokens"], asked["tool_choice"]) == ("medium", 4096, "none")
    assert "## Results" in asked["messages"][1]["content"]


def test_without_a_threshold_the_trigger_is_the_windows_share(live):
    unknown = _arm("on")
    known = _arm("on", model=LiveModel(window=_window(live.threshold)))

    # An unknown window and no setting: nothing compacts before a provider refuses.
    assert (unknown["threshold_tokens"], unknown["summaries"], unknown["generation"]) == (None, 0, 0)
    assert unknown["prompt_tokens"] == live.off["prompt_tokens"]
    assert known["threshold_tokens"] is None and known["summaries"] >= 1
    # The same setting in both rows; only this tells the arm that could compact from the one that could not.
    assert (unknown["compacting"], known["compacting"]) == (False, True)


def test_a_row_says_whether_its_arm_could_compact(live):
    assert (live.off["compacting"], live.on["compacting"]) == (False, True)
    # The loop builds its budget before its first call, so a conversation the model never
    # answered knows it as well.
    silent = {"model": LiveModel(failing=("loop",))}
    assert _arm("on", threshold_tokens=live.threshold, **silent)["compacting"] is True
    assert _arm("on", **silent)["compacting"] is False
    assert _arm("off", threshold_tokens=live.threshold, **silent)["compacting"] is False


def test_a_summary_the_provider_refused_is_not_counted(live):
    refused = _arm("on", model=LiveModel(failing=("summary",)), threshold_tokens=live.threshold)

    # Every summary call failed: none is counted, none took tokens, and each is listed.
    assert (refused["summaries"], refused["summary_tokens"]) == (0, 0)
    assert len(refused["failed_calls"]) >= live.on["summaries"] >= 1
    assert refused["compacting"] is True
    assert "| 0 | " in run_live.markdown([refused]).splitlines()[-1]


def test_without_compaction_the_loop_trims_as_it_does_today(monkeypatch):
    monkeypatch.setattr(agent_loop, "MAX_TRANSCRIPT_MESSAGES", 8)

    row = _arm("off")

    # Two runs are stored, and the next request's message pushes the older one out.
    # The facts are still read from the whole conversation.
    assert row["context_messages"] == 5 and row["unbound"] == []
    kept = {"peak-HT9", "mesher"}
    assert _verdicts(row) == {name: "correct" if name in kept else "missing" for name in IDS}
    assert row["follow_ups"] == {"hotter": "no_call", "plot": "correct"}
    assert row["prompt_tokens"] != sorted(row["prompt_tokens"])


def test_with_compaction_nothing_is_trimmed(monkeypatch, live):
    monkeypatch.setattr(agent_loop, "MAX_TRANSCRIPT_MESSAGES", 8)
    lost = {"life-SS316"}  # in a result's table of values only, which a stub does not keep

    row = _arm("on", threshold_tokens=live.threshold)

    # Every run reaches a summary: no turn leaves the list at the limit of 8 messages,
    # where ``off`` keeps two facts (the test above).
    assert {name for name, verdict in _verdicts(row).items() if verdict != "correct"} == lost
    assert row["summaries"] == live.on["summaries"] >= 1
    assert row["follow_ups"] == {"hotter": "correct", "plot": "correct"}


def test_the_next_request_is_trimmed_only_without_compaction(monkeypatch):
    monkeypatch.setattr(agent_loop, "MAX_TRANSCRIPT_MESSAGES", 8)
    # A window far larger than the conversation: nothing is compacted, so only the trim
    # differs.
    trimmed, whole = _arm("off"), _arm("on", model=LiveModel(window=1_000_000))

    assert (trimmed["summaries"], whole["summaries"]) == (0, 0)
    assert (trimmed["stored_messages"], trimmed["context_messages"]) == (8, 5)
    assert (whole["stored_messages"], whole["context_messages"]) == (32, 33)
    assert set(_verdicts(whole).values()) == {"correct"}


def test_where_nothing_triggers_a_compaction_the_arm_that_compacts_trims_as_well(monkeypatch):
    monkeypatch.setattr(agent_loop, "MAX_TRANSCRIPT_MESSAGES", 8)
    # An unknown window and no setting: the loop keeps its message limit, and so does
    # the context the questions are asked from.
    trimmed, bounded = _arm("off"), _arm("on")

    assert (bounded["summaries"], bounded["generation"]) == (0, 0)
    assert (bounded["stored_messages"], bounded["context_messages"]) == (8, 5)
    assert _verdicts(bounded) == _verdicts(trimmed)
    assert bounded["prompt_tokens"] == trimmed["prompt_tokens"]


def test_a_conversation_that_leaves_its_script_stops_there_and_is_asked_what_it_holds():
    turns = [*SCRIPT["turns"][:2], {"say": SCRIPT["turns"][2], "expect": "plan_ready"}, *SCRIPT["turns"][3:]]

    row = _arm("off", _script(turns=turns))

    assert (row["turns"], row["turns_done"], row["loop_calls"]) == (8, 2, 6)
    assert row["stopped"].startswith("screening, turn 3: ended with completed, not plan_ready: Done: A709 at")
    # The third run was made before its turn ended another way; the later ones never were.
    assert row["unbound"] == [f"peak-{material}" for material in list(RUNS)[3:]]
    assert _verdicts(row) == dict.fromkeys(["peak-SS316", "peak-SS304", "peak-A709", "life-SS316", "mesher"], "correct")
    assert row["follow_ups"] == {"hotter": "no_call", "plot": "correct"}


def test_a_follow_up_about_a_run_that_was_never_made_is_not_asked():
    model = LiveModel()

    row = _arm("off", _script(turns=SCRIPT["turns"][1:2], probes=[]), model)

    assert (row["unbound"], row["probes"], row["follow_ups"]) == (["plot"], [], {"hotter": "no_call"})
    assert "plot" not in model.kinds()


def test_a_conversation_the_model_never_answered_has_nothing_to_ask():
    model = LiveModel(failing=("loop",))

    row = _arm("on", model=model, threshold_tokens=10_000)

    assert (row["turns_done"], row["loop_calls"], row["prompt_tokens"]) == (0, 0, [])
    assert "turn 1: ended with error" in row["stopped"]
    assert row["failed_calls"] == ["LLMProviderError: the loop call was refused"]
    assert (row["probes"], row["follow_ups"], row["unbound"]) == ([], {}, [*IDS, "hotter", "plot"])
    assert "context_tokens" not in row and set(model.kinds()) == {"title", "loop"}


def test_a_refused_question_is_listed_and_not_graded():
    row = _arm("off", _script(turns=SCRIPT["turns"][:1]), LiveModel(failing=("probes", "plot")))

    assert row["errors"] == [
        "LLMProviderError: the probes call was refused",
        "Follow-up call: LLMProviderError: the plot call was refused",
    ]
    # The other follow-up was asked; the run it names was not made in this one turn.
    assert set(_verdicts(row).values()) == {"unanswered"} and row["follow_ups"] == {"hotter": "no_call"}
    # Refused after the conversation: its own calls all went through.
    assert row["failed_calls"] == []


def test_a_request_whose_tokens_the_provider_did_not_report_counts_none():
    class Silent(LiveModel):
        async def chat(self, *args: Any, **kwargs: Any) -> ChatResponse:
            return replace(await super().chat(*args, **kwargs), usage=None)

    row = _arm("off", _script(turns=SCRIPT["turns"][:1], probes=[], follow_ups=[]), Silent())

    assert (row["prompt_tokens"], row["completion_tokens"]) == ([0, 0], 0)


# --- every arm of every script ------------------------------------------------------


def test_every_arm_of_every_script_runs_each_repeat(live):
    scripts = [_script("one", turns=SCRIPT["turns"][:1], probes=[], follow_ups=[]), _script("two")]
    seen: List[Dict[str, Any]] = []

    rows = asyncio.run(
        run_live.run(scripts, LiveModel(), threshold_tokens=live.threshold, repeats=2, on_row=seen.append)
    )

    assert seen == rows
    assert [(row["repeat"], row["conversation"], row["arm"]) for row in rows] == [
        (repeat, name, arm) for repeat in (0, 1) for name in ("one", "two") for arm in ("off", "on")
    ]
    assert [row["threshold_tokens"] for row in rows] == [None, live.threshold] * 4
    assert rows[3]["summaries"] == rows[7]["summaries"] == live.on["summaries"]


def test_the_defaults_are_every_arm_once_at_the_windows_share():
    script = _script(turns=SCRIPT["turns"][:1], probes=[], follow_ups=[])

    rows = asyncio.run(run_live.run([script], LiveModel()))

    assert [(row["repeat"], row["arm"], row["threshold_tokens"]) for row in rows] == [
        (0, "off", None),
        (0, "on", None),
    ]
    assert (run_live.ARMS, run_live.REPEATS) == (("off", "on"), 1)


# --- the report ------------------------------------------------------------------------


def _row(name: str, arm: str, **changes: Any) -> Dict[str, Any]:
    row = {
        "conversation": name,
        "arm": arm,
        "repeat": 0,
        "threshold_tokens": 32_000 if arm == "on" else None,
        "compacting": arm == "on",
        "turns": 4,
        "turns_done": 4,
        "stopped": None,
        "prompt_tokens": [1_000, 2_500],
        "summaries": 0,
        "seconds": 1.4,
        "probes": [{"verdict": "correct"}, {"verdict": "missing"}],
        "follow_ups": {"a": "correct"},
    }
    return {**row, **changes}


def test_the_report_has_a_line_for_each_conversation_and_arm_and_one_for_each_arm():
    rows = [
        _row("one", "off"),
        _row("one", "on", prompt_tokens=[1_000, 1_200], summaries=2),
        _row("two", "off", follow_ups={"a": "no_call", "b": "correct"}),
        _row("two", "on", turns_done=1, stopped="two, turn 2: ended with error", prompt_tokens=[], probes=[]),
        _row("two", "on", repeat=1, seconds=2.2),
    ]

    assert run_live.markdown(rows).splitlines() == [
        "# Live compaction run",
        "",
        "The arms that compact do so above 32,000 tokens.",
        "",
        "| Conversation | Arm | Turns | Loop calls | Prompt tokens | Largest request | Summaries | Probes right "
        "| Follow-ups right | Model seconds |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        "| one | off | 4 of 4 | 2 | 3,500 | 2,500 | 0 | 1 of 2 | 1 of 1 | 1 |",
        "| one | on | 4 of 4 | 2 | 2,200 | 1,200 | 2 | 1 of 2 | 1 of 1 | 1 |",
        "| two | off | 4 of 4 | 2 | 3,500 | 2,500 | 0 | 1 of 2 | 1 of 2 | 1 |",
        "| two | on | 5 of 8 | 2 | 3,500 | 2,500 | 0 | 1 of 2 | 2 of 2 | 4 |",
        "| **All** | off | 8 of 8 | 4 | 7,000 | 2,500 | 0 | 2 of 4 | 2 of 3 | 3 |",
        "| **All** | on | 9 of 12 | 4 | 5,700 | 2,500 | 2 | 2 of 4 | 3 of 3 | 5 |",
        "",
        "Conversations that left their script:",
        "",
        "- on, repeat 0: two, turn 2: ended with error",
    ]


def test_the_report_names_the_trigger_of_the_on_arm():
    share = run_live.markdown([_row("one", "on", threshold_tokens=None)])
    off_only = run_live.markdown([_row("one", "off", prompt_tokens=[])])

    assert "The arms that compact do so above the loop's default trigger.\n" in share
    assert "| one | on | 4 of 4 |" in share
    assert "that compact" not in off_only and "left their script" not in off_only
    assert "Nothing could trigger" not in share + off_only
    assert "| one | off | 4 of 4 | 0 | 0 | 0 | 0 | 1 of 2 | 1 of 1 | 1 |" in off_only


def test_the_report_names_the_conversations_whose_on_arm_could_not_compact():
    idle = {"threshold_tokens": None, "compacting": False}
    none = run_live.markdown([_row("one", "off"), _row("one", "on", **idle)]).splitlines()
    some = run_live.markdown(
        [_row("one", "on", **idle), _row("one", "on", repeat=1, **idle), _row("two", "on"), _row("zero", "on", **idle)]
    ).splitlines()
    note = (
        "Nothing could trigger a compaction in the compacting arm of {}: the model's context window is unknown "
        "and no threshold is set. Those rows trim their transcript as `off` does and compare nothing."
    )

    # No arm compacted: the report does not say that any did.
    assert none[:4] == ["# Live compaction run", "", note.format("one"), ""]
    assert not any("that compact do so" in line for line in none)
    # Some did: both are said, each conversation once.
    assert some[2:6] == ["The arms that compact do so above 32,000 tokens.", "", note.format("one, zero"), ""]


def test_an_arm_that_could_not_compact_is_reported_as_such():
    report = run_live.markdown([_arm("off"), _arm("on")])

    assert "that compact do so" not in report
    assert "Nothing could trigger a compaction in the compacting arm of screening:" in report


# --- the command ---------------------------------------------------------------------


@pytest.fixture
def command(live, monkeypatch, tmp_path):
    """``main`` with a model in place of the profile's and the trigger in the environment."""
    model = LiveModel()
    monkeypatch.setattr(runtime, "create_llm", lambda: model)
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS", str(live.threshold))
    script = tmp_path / "screening.yaml"
    script.write_text(yaml.safe_dump(SCRIPT), encoding="utf-8")
    out = tmp_path / "runs" / "live"

    def run_it(*args: str) -> int:
        return run_live.main([str(script), "--out", str(out), *args])

    run_it.model, run_it.out, run_it.script = model, out, script
    return run_it


def _lines(path: Any) -> List[Dict[str, Any]]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


def test_the_command_runs_both_arms_with_the_deployments_trigger(command, live, capsys):
    assert command() == 0

    rows = _lines(command.out / "rows.jsonl")
    assert [(row["arm"], row["threshold_tokens"], row["summaries"]) for row in rows] == [
        ("off", None, 0),
        ("on", live.threshold, live.on["summaries"]),
    ]
    captured = capsys.readouterr()
    assert captured.out == (command.out / "report.md").read_text(encoding="utf-8") == run_live.markdown(rows)
    assert f"The arms that compact do so above {live.threshold:,} tokens." in captured.out
    assert captured.err.splitlines() == [
        "screening, repeat 0, off: 8 of 8 turns, 0 summaries",
        f"screening, repeat 0, on: 8 of 8 turns, {live.on['summaries']} summaries",
    ]
    # One client for the whole run, closed when it is over.
    assert (command.model.opened, command.model.closed) == (1, 1)


def test_the_command_takes_the_arms_and_the_repeats(command, capsys):
    assert command("--arms", "on", "--repeats", "2") == 0

    assert [(row["repeat"], row["arm"]) for row in _lines(command.out / "rows.jsonl")] == [(0, "on"), (1, "on")]


def test_without_the_setting_or_a_known_window_the_command_reports_that_nothing_compacts(command, monkeypatch, capsys):
    monkeypatch.delenv("ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS")

    assert command("--arms", "on") == 0

    # The command's model has no known window: without the setting nothing triggers a compaction,
    # and the report says that instead of naming a trigger.
    rows = _lines(command.out / "rows.jsonl")
    assert [(row["threshold_tokens"], row["summaries"], row["compacting"]) for row in rows] == [(None, 0, False)]
    report = capsys.readouterr().out
    assert "Nothing could trigger a compaction in the compacting arm of screening:" in report
    assert "compact do so above" not in report


def test_the_command_never_writes_over_an_earlier_run(command, capsys):
    assert command("--arms", "off") == 0
    before = (command.out / "rows.jsonl").read_text(encoding="utf-8")
    calls = len(command.model.calls)
    capsys.readouterr()

    assert command("--arms", "off") == 1

    assert (
        capsys.readouterr().err
        == f"{command.out / 'rows.jsonl'} holds an earlier run; give this one a directory of its own\n"
    )
    assert (command.out / "rows.jsonl").read_text(encoding="utf-8") == before and len(command.model.calls) == calls


@pytest.mark.parametrize(
    "setting, text, problem",
    [
        ("32k", None, "ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS is a positive number of tokens, not '32k'"),
        ("32000", "turns: []", "screening: a script needs a list of turns"),
        ("32000", "turns: [", "while parsing a flow"),
    ],
)
def test_a_setting_or_a_script_that_cannot_be_read_stops_the_command(
    command, monkeypatch, capsys, setting, text, problem
):
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS", setting)
    if text is not None:
        command.script.write_text(text, encoding="utf-8")

    assert command() == 1

    assert problem in capsys.readouterr().err
    assert command.model.calls == [] and not command.out.exists()
