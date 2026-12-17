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

"""Replay recorded orchestrator conversations under each compaction strategy, and score them.

A recording (``evals/record.py``) holds one conversation in full. This walks it once per
arm, window and repeat, as ``compaction_eval.replay`` does: no call of the loop is made
again. What each arm leaves of the conversation is then put to the loop's model, which
answers the script's probes and makes one call for each of its follow-ups. The arms:

- ``full``: everything. The ceiling; a probe that fails here is wrong.
- ``today``: what the loop keeps without compaction, ``trim_transcript``.
- ``stubs``: old tool results become one-line stubs.
- ``compact``: the loop's compaction, with its summary on the loop's alias.
- ``compact-small``: the same, with the summary on ``small``.
- ``tail-only``: the tail with no summary. The floor.
- ``damaged``: ``compact`` with a summary that says nothing. A benchmark that scores
  it like ``compact`` measures nothing.

The compactor is the loop's own (``agent_loop._ContextKeeper``), so its tail, its stubs
and its summary prompt are what a turn would use. Sizes are estimates at four
characters per token, which every machine counts alike; a window here is that many
estimated tokens.

Within one repeat, arms that leave the same context share one set of answers: the
model is asked once per distinct context. Two arms then differ only where what they
kept differs, and the widest contexts are not paid for at every window.

The system prompt of a context is the one of the last recorded call. It lists every
artifact, and the newest inputs of each skill up to the turn before the last.

Run it from this agent's directory, with the model profile in the environment::

    .venv/bin/python -m evals.run_compaction evals/scripts/screening.yaml --out eval_runs/pilot

It writes ``rows.jsonl`` (one scored run per line, as it finishes), ``report.json`` and
``report.md``, and never over an earlier run. See ``docs/design/context-compaction-eval.md``.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

import yaml
from prometheus_api.llm_client import ContextBudget, LLMClientError
from prometheus_api.llm_client.compaction_eval import (
    COMPACT,
    CORRECT,
    FULL,
    STUBS,
    TAIL_ONLY,
    TODAY,
    Answers,
    BlankSummariser,
    Fact,
    FollowUp,
    RecordedCall,
    Recording,
    RecordingClient,
    ask,
    follow_up_call,
    grade_call,
    markdown,
    replay,
    report,
    score,
)

from orchestrator import agent_loop, runtime

from .record import LOOP_ALIAS, RECORDINGS, Script, ScriptError, check

WINDOWS = (16_000, 32_000, 64_000)
REPEATS = 3


@dataclass(frozen=True)
class Arm:
    """One thing the benchmark compares: a strategy, and who writes its summaries."""

    name: str
    strategy: str
    alias: str = LOOP_ALIAS
    blank: bool = False


ARMS = (
    Arm("full", FULL),
    Arm("today", TODAY),
    Arm("stubs", STUBS),
    Arm("compact", COMPACT),
    Arm("compact-small", COMPACT, alias="small"),
    Arm("tail-only", TAIL_ONLY),
    Arm("damaged", COMPACT, blank=True),
)


def trimmed(messages: Sequence[Any], budget: Optional[ContextBudget] = None, tools: Any = None) -> List[int]:
    """The positions the loop keeps today, whatever the window: the system prompt, and
    what ``trim_transcript`` has left of the transcript by the time this list is sent.

    The loop trims before every call and keeps what is left, so the cuts add up: a task
    longer than the limit keeps the cut that was made while it was shorter. A call sent
    everything before the assistant message that answers it. A list that ends with the
    loop's answer waits for the user, whose next message is trimmed with it.

    The loop also trims what it stores when a turn pauses for the user. That cut is
    not replayed; it can differ only where one task fills the limit by itself.

    A list over the window is still sent whole. Today the provider would refuse it,
    which the report shows as the share of the lists over the threshold.
    """
    transcript = list(messages[1:])
    start = 0
    for end in (index for index, message in enumerate(transcript) if message.get("role") == "assistant"):
        start = end - len(agent_loop.trim_transcript(transcript[start:end]))
    waiting = bool(transcript) and transcript[-1].get("role") == "assistant"
    last = [*transcript[start:], {"role": "user"}] if waiting else transcript[start:]
    start = len(transcript) + waiting - len(agent_loop.trim_transcript(last))
    return [0, *range(start + 1, len(messages))]


async def _question(
    llm: Any, facts: Sequence[Fact], follow_ups: Sequence[FollowUp], context: Sequence[Any], tools: Any
) -> Tuple[Answers, Dict[str, str]]:
    """What the loop's model answers from *context*: the probes, and the grade of the
    call it makes for each follow-up. Asked as the loop calls its model."""
    asked = {"model": LOOP_ALIAS, "tools": tools, "max_tokens": agent_loop.MAX_OUTPUT_TOKENS}
    answers = await ask(llm, facts, context, **asked)
    grades: Dict[str, str] = {}
    errors: List[str] = []
    for follow_up in follow_ups:
        try:
            call = await follow_up_call(llm, follow_up, context, **asked)
        except LLMClientError as exc:
            # Not graded: a call that failed says nothing about what the model would do.
            errors.append(f"Follow-up call: {type(exc).__name__}: {exc}")
        else:
            grades[follow_up.id] = grade_call(follow_up, call)
    return replace(answers, errors=(*answers.errors, *errors)), grades


async def run_arm(
    arm: Arm,
    calls: Sequence[RecordedCall],
    facts: Sequence[Fact],
    follow_ups: Sequence[FollowUp],
    llm: Any,
    *,
    window: int,
    conversation: str = "",
    repeat: int = 0,
    answered: Optional[Dict[str, Tuple[Answers, Dict[str, str]]]] = None,
) -> Dict[str, Any]:
    """One scored run (``compaction_eval.score``) of *arm* over a loop's recorded *calls*.

    *facts* and *follow_ups* are bound to the recording (``record.check``). *llm* is
    an open ``AsyncLLMClient``: it writes the summaries and answers for the loop.
    *answered* holds the answers to the contexts already asked, and takes this one's.
    """
    budget = ContextBudget(window=window, reserve_output=agent_loop.MAX_OUTPUT_TOKENS)
    summariser = RecordingClient(BlankSummariser() if arm.blank else llm)
    # The loop's own compactor. Its tail reaches back to the newest user message, so
    # the task in progress stays verbatim, as ``may_summarise`` keeps it in a turn.
    compactor = agent_loop._ContextKeeper(summariser).compactor
    compactor.model = arm.alias
    replayed = await replay(calls, arm.strategy, budget=budget, compactor=compactor, today=trimmed)
    answered = {} if answered is None else answered
    context = json.dumps(replayed.context, sort_keys=True)
    if context not in answered:
        answered[context] = await _question(llm, facts, follow_ups, replayed.context, calls[-1].tools)
    answers, grades = answered[context]
    return score(
        replayed,
        facts,
        answers,
        budget=budget,
        arm=arm.name,
        conversation=conversation,
        repeat=repeat,
        follow_ups=grades,
        summary_calls=summariser.recording.calls,
    )


async def run(
    conversations: Sequence[Tuple[Script, Recording]],
    llm: Any,
    *,
    windows: Sequence[int] = WINDOWS,
    repeats: int = REPEATS,
    arms: Sequence[Arm] = ARMS,
    on_row: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> List[Dict[str, Any]]:
    """Every arm at every window, *repeats* times, for each script and its recording.

    Every script is bound to its recording before the first model call, so a probe
    that points at nothing costs nothing. *on_row* gets each scored run as it finishes.
    """
    bound = [(script, recording, await check(script, recording)) for script, recording in conversations]
    rows = []
    for repeat in range(repeats):
        for script, recording, (facts, follow_ups) in bound:
            calls = recording.loop_calls(LOOP_ALIAS)
            answered: Dict[str, Tuple[Answers, Dict[str, str]]] = {}
            for window in windows:
                for arm in arms:
                    row = await run_arm(
                        arm,
                        calls,
                        facts,
                        follow_ups,
                        llm,
                        window=window,
                        conversation=script.name,
                        repeat=repeat,
                        answered=answered,
                    )
                    rows.append(row)
                    if on_row is not None:
                        on_row(row)
    return rows


async def _run(args: argparse.Namespace) -> int:
    by_name = {arm.name: arm for arm in ARMS}
    kept = args.out / "rows.jsonl"

    def keep(row: Dict[str, Any]) -> None:
        # Written as it finishes: a run that stops keeps what it has paid for.
        with kept.open("a", encoding="utf-8") as lines:
            lines.write(json.dumps(row) + "\n")
        correct = sum(probe["verdict"] == CORRECT for probe in row["probes"])
        print(
            f"{row['conversation']}, repeat {row['repeat']}, window {row['window']}, {row['arm']}: "
            f"{correct} of {len(row['probes'])} probes correct",
            file=sys.stderr,
        )

    try:
        if kept.exists():
            raise ScriptError(f"{kept} holds an earlier run; give this one a directory of its own")
        scripts = [Script.load(path) for path in args.scripts]
        recordings = [Recording.load(args.recordings / f"{script.name}.json.gz") for script in scripts]
        args.out.mkdir(parents=True, exist_ok=True)
        async with runtime.create_llm() as llm:
            rows = await run(
                list(zip(scripts, recordings)),
                llm,
                windows=args.windows,
                repeats=args.repeats,
                arms=[by_name[name] for name in args.arms],
                on_row=keep,
            )
    except (ValueError, OSError, yaml.YAMLError) as exc:
        print(f"{exc}", file=sys.stderr)
        return 1
    result = report(rows)
    (args.out / "report.json").write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")
    (args.out / "report.md").write_text(markdown(result), encoding="utf-8")
    print(markdown(result), end="")
    return 0


def main(argv: Optional[Sequence[str]] = None) -> int:
    names = [arm.name for arm in ARMS]
    parser = argparse.ArgumentParser(description="Replay recorded orchestrator conversations and score each arm.")
    parser.add_argument("scripts", type=Path, nargs="+", help="scripts, e.g. evals/scripts/screening.yaml")
    parser.add_argument("--out", type=Path, required=True, help="the directory of the rows and the report")
    parser.add_argument("--recordings", type=Path, default=RECORDINGS, help="where the recordings are")
    parser.add_argument("--windows", type=int, nargs="+", default=list(WINDOWS), help="context windows in tokens")
    parser.add_argument("--repeats", type=int, default=REPEATS, help="runs of each arm at each window")
    parser.add_argument("--arms", nargs="+", choices=names, default=names, help="the arms to run")
    return asyncio.run(_run(parser.parse_args(argv)))


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
