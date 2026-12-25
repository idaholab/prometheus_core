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

"""Run scripted orchestrator conversations live, with compaction off and on, and score them.

The replay (``evals/run_compaction.py``) applies each strategy to a conversation that
was recorded without compaction. Here the conversation itself runs again, turn by turn,
through the loop as the service runs it, once for each arm:

- ``off``: no compaction. The loop trims its transcript at its limit, as it does today.
- ``on``: the loop compacts, above ``ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS`` when the
  environment sets it and at the loop's default trigger when it does not (its share of
  the model's context window, capped for a very large one). It does not trim: this is
  what ``ORCHESTRATOR_COMPACTION=true`` gives a deployment. Where the model's window is
  unknown and no threshold is set, nothing triggers a compaction and the loop trims as
  under ``off``: the row says so (``compacting`` is false) and the report names it.

The model answers each turn from what its arm left it, so a conversation can go another
way than its script. One that does stops at that turn, and its row says so.

After the last turn the loop's model is asked the script's probes and makes one call
for each follow-up. It is given the conversation as the last turn left it: the system
prompt of the last call and the stored transcript, with its summary under ``on`` and
trimmed as the next request would trim it under ``off``. A compaction that the next
call would make first is not made. The answers are graded against this conversation's own messages, which are kept
in full beside it. A probe or a follow-up about something this conversation did not
get to is not asked, and the row lists it (``unbound``).

A request's size is the provider's token count (``prompt_tokens``). ``context_tokens``,
the size of what the questions are asked from, is the local estimate at four characters
per token. The skills are the simulated ones, and nothing outside the process is
reached but the model.

Run it from this agent's directory, with the model profile in the environment::

    ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS=32000 \\
        .venv/bin/python -m evals.run_live evals/scripts/screening.yaml --out eval_runs/live

It writes ``rows.jsonl`` (one conversation of one arm per line, as it finishes) and
``report.md``, and never over an earlier run. See ``docs/design/context-compaction-eval.md``.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

import yaml
from prometheus_api.llm_client import ContextBudget
from prometheus_api.llm_client.compaction_eval import (
    CORRECT,
    Fact,
    FollowUp,
    ProbeError,
    RecordedCall,
    RecordingClient,
    bind,
)

from orchestrator import agent_loop, runtime

from .record import LOOP_ALIAS, Live, Memory, Script, ScriptError, TurnError, converse
from .run_compaction import question

ARMS = ("off", "on")
REPEATS = 1


def _tokens(call: RecordedCall, key: str = "prompt_tokens") -> int:
    """What the provider counted for *call*; 0 when it reported nothing."""
    return int((call.usage or {}).get(key) or 0)


def _bound(script: Script, transcript: Sequence[Any]) -> Tuple[List[Fact], List[FollowUp], List[str]]:
    """The probes and the follow-ups of *script* that *transcript* answers, and the ids
    of those it does not: the conversation stopped before them or went another way."""
    facts: List[Fact] = []
    follow_ups: List[FollowUp] = []
    unbound: List[str] = []
    for probe in script.probes:
        try:
            facts += bind([probe], transcript)
        except ProbeError:
            unbound.append(probe.id)
    for follow_up in script.follow_ups:
        try:
            follow_ups.append(follow_up.bound(transcript))
        except ProbeError:
            unbound.append(follow_up.id)
    return facts, follow_ups, unbound


async def run_arm(
    arm: str, script: Script, llm: Any, *, threshold_tokens: Optional[int] = None, repeat: int = 0
) -> Dict[str, Any]:
    """One conversation of *script* under *arm*, and what the model knows of it afterwards.

    *llm* is an open ``AsyncLLMClient``: it is the loop's model, it writes the
    summaries and it answers the questions. *threshold_tokens* is the trigger of the
    arms that compact; ``None`` leaves it at the loop's default.
    """
    live = Live(compaction=arm != "off", threshold_tokens=threshold_tokens)
    recorder = RecordingClient(llm, name=script.name)
    memory = Memory()
    stopped: Optional[TurnError] = None
    try:
        await converse(script, recorder, memory=memory, live=live)
    except TurnError as exc:
        stopped = exc
    calls = recorder.recording.calls
    loop = recorder.recording.loop_calls(LOOP_ALIAS)
    # The loop's alias without tools: the compactor's summary. The title is on ``small``.
    # A summary the provider refused is no summary; ``failed_calls`` lists it.
    summaries = [call for call in calls if not call.tools and call.alias == LOOP_ALIAS and call.error is None]
    row: Dict[str, Any] = {
        "conversation": script.name,
        "arm": arm,
        "repeat": repeat,
        "threshold_tokens": threshold_tokens if live.compaction else None,
        # Whether a compaction could be triggered: not without compaction, and not where the
        # model's window is unknown and no threshold is set. Such an arm trims, as ``off`` does.
        "compacting": live.compaction and memory.document.get("compaction_trigger") is not False,
        "turns": len(script.turns),
        "turns_done": len(script.turns) if stopped is None else stopped.turn - 1,
        "stopped": None if stopped is None else str(stopped),
        "loop_calls": len(loop),
        "prompt_tokens": [_tokens(call) for call in loop],
        "completion_tokens": sum(_tokens(call, "completion_tokens") for call in loop),
        "summaries": len(summaries),
        "summary_tokens": sum(_tokens(call) + _tokens(call, "completion_tokens") for call in summaries),
        "generation": int((memory.document.get("compaction") or {}).get("generation") or 0),
        # Provider tokens per token of the loop's own estimate, as the last call left it.
        "calibration": (memory.document.get("token_calibration") or {}).get("ratio"),
        # What the conversation wrote, and what is left of it in storage.
        "messages": len(memory.messages),
        "stored_messages": len(memory.document.get("llm_messages") or []),
        "seconds": round(sum(call.seconds for call in calls), 1),
        "failed_calls": [call.error for call in calls if call.error],
        "probes": [],
        "follow_ups": {},
        "unbound": [probe.id for probe in script.probes] + [follow_up.id for follow_up in script.follow_ups],
        "errors": [],
    }
    if not loop:
        # The model never answered: there is no conversation to ask about.
        return row
    system = loop[-1].messages[0]
    transcript = [system, *agent_loop.llm_view(list(memory.messages.values()))[0]]
    facts, follow_ups, row["unbound"] = _bound(script, transcript)
    # Where compaction does not bound the transcript, the next request trims before
    # its first call, with the user's message in the list (``bounded_transcript``).
    stored = [*memory.document["llm_messages"], {"role": "user"}]
    kept = (stored if row["compacting"] else agent_loop.trim_transcript(stored))[:-1]
    context = [system, *agent_loop.llm_view(kept, memory.document.get("compaction"))[0]]
    answers, grades = await question(llm, facts, follow_ups, context, loop[-1].tools)
    row["probes"] = [
        {"id": fact.probe.id, "category": fact.probe.category, "verdict": answers.verdict(fact)} for fact in facts
    ]
    row["follow_ups"] = grades
    row["errors"] = list(answers.errors)
    row["context_messages"] = len(context)
    row["context_tokens"] = ContextBudget(window=None).estimate(context, tools=loop[-1].tools)
    return row


async def run(
    scripts: Sequence[Script],
    llm: Any,
    *,
    threshold_tokens: Optional[int] = None,
    repeats: int = REPEATS,
    arms: Sequence[str] = ARMS,
    on_row: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> List[Dict[str, Any]]:
    """Every arm of every script, *repeats* times. *on_row* gets each row as it finishes."""
    rows = []
    for repeat in range(repeats):
        for script in scripts:
            for arm in arms:
                row = await run_arm(arm, script, llm, threshold_tokens=threshold_tokens, repeat=repeat)
                rows.append(row)
                if on_row is not None:
                    on_row(row)
    return rows


_HEADERS = (
    "Conversation",
    "Arm",
    "Turns",
    "Loop calls",
    "Prompt tokens",
    "Largest request",
    "Summaries",
    "Probes right",
    "Follow-ups right",
    "Model seconds",
)


def _line(name: str, group: Sequence[Dict[str, Any]]) -> List[str]:
    """One line of the report: *group* is the rows of one arm."""
    probes = [probe["verdict"] for row in group for probe in row["probes"]]
    grades = [grade for row in group for grade in row["follow_ups"].values()]
    sent = [tokens for row in group for tokens in row["prompt_tokens"]]
    return [
        name,
        group[0]["arm"],
        f"{sum(row['turns_done'] for row in group)} of {sum(row['turns'] for row in group)}",
        str(len(sent)),
        f"{sum(sent):,}",
        f"{max(sent, default=0):,}",
        str(sum(row["summaries"] for row in group)),
        f"{probes.count(CORRECT)} of {len(probes)}",
        f"{grades.count(CORRECT)} of {len(grades)}",
        f"{sum(row['seconds'] for row in group):,.0f}",
    ]


def markdown(rows: Sequence[Dict[str, Any]]) -> str:
    """*rows* as one table: a line per conversation and arm, then a line per arm."""
    groups: Dict[Tuple[str, str], List[Dict[str, Any]]] = {}
    arms: Dict[str, List[Dict[str, Any]]] = {}
    for row in rows:
        groups.setdefault((row["conversation"], row["arm"]), []).append(row)
        arms.setdefault(row["arm"], []).append(row)
    lines = [_line(name, group) for (name, _), group in groups.items()]
    lines += [_line("**All**", group) for group in arms.values()]
    thresholds = {row["threshold_tokens"] for row in rows if row["compacting"]}
    trigger = ", ".join(f"{tokens:,} tokens" if tokens else "the loop's default trigger" for tokens in thresholds)
    idle = sorted({row["conversation"] for row in rows if row["arm"] != "off" and not row["compacting"]})
    text = ["# Live compaction run", ""]
    text += [f"The arms that compact do so above {trigger}.", ""] if thresholds else []
    if idle:
        text += [
            f"Nothing could trigger a compaction in the compacting arm of {', '.join(idle)}: the model's context "
            "window is unknown and no threshold is set. Those rows trim their transcript as `off` does and "
            "compare nothing.",
            "",
        ]
    text += ["| " + " | ".join(_HEADERS) + " |", "|" + " --- |" * len(_HEADERS)]
    text += ["| " + " | ".join(line) + " |" for line in lines]
    stopped = [row for row in rows if row["stopped"]]
    text += ["", "Conversations that left their script:", ""] if stopped else []
    text += [f"- {row['arm']}, repeat {row['repeat']}: {row['stopped']}" for row in stopped]
    return "\n".join(text) + "\n"


async def _run(args: argparse.Namespace) -> int:
    kept = args.out / "rows.jsonl"

    def keep(row: Dict[str, Any]) -> None:
        # Written as it finishes: a run that stops keeps what it has paid for.
        with kept.open("a", encoding="utf-8") as lines:
            lines.write(json.dumps(row) + "\n")
        print(
            f"{row['conversation']}, repeat {row['repeat']}, {row['arm']}: "
            f"{row['turns_done']} of {row['turns']} turns, {row['summaries']} summaries",
            file=sys.stderr,
        )

    try:
        if kept.exists():
            raise ScriptError(f"{kept} holds an earlier run; give this one a directory of its own")
        scripts = [Script.load(path) for path in args.scripts]
        # The deployment's own setting, read as the service reads it.
        threshold_tokens = runtime.compaction_threshold_tokens()
        args.out.mkdir(parents=True, exist_ok=True)
        async with runtime.create_llm() as llm:
            rows = await run(
                scripts, llm, threshold_tokens=threshold_tokens, repeats=args.repeats, arms=args.arms, on_row=keep
            )
    except (ValueError, OSError, yaml.YAMLError) as exc:
        print(f"{exc}", file=sys.stderr)
        return 1
    report = markdown(rows)
    (args.out / "report.md").write_text(report, encoding="utf-8")
    print(report, end="")
    return 0


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Run scripted orchestrator conversations with compaction off and on.")
    parser.add_argument("scripts", type=Path, nargs="+", help="scripts, e.g. evals/scripts/screening.yaml")
    parser.add_argument("--out", type=Path, required=True, help="the directory of the rows and the report")
    parser.add_argument("--repeats", type=int, default=REPEATS, help="runs of each arm")
    parser.add_argument("--arms", nargs="+", choices=ARMS, default=list(ARMS), help="the arms to run")
    return asyncio.run(_run(parser.parse_args(argv)))


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
