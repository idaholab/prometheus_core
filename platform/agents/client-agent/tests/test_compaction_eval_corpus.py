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

"""The compaction benchmark's committed conversations (``evals/scripts``, ``evals/recordings``).

No model is called: a recording is read from its file, its script is bound to it and run
again on the recorded replies.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any, Dict, List, Tuple

import pytest

import runtime_stub  # noqa: F401  (installs prometheus_api.agent stubs)

from prometheus_api.llm_client import ContextBudget
from prometheus_api.llm_client.compaction import MAX_ANCHORS
from prometheus_api.llm_client.compaction_eval import Recording

from evals import record
from evals.record import LOOP_ALIAS, RECORDINGS, Script

SCRIPTS = sorted((Path(record.__file__).parent / "scripts").glob("*.yaml"))


# The ten cases of the design (docs/design/context-compaction-eval.md, section 5), by number.
CASES = [
    "screening",
    "redo",
    "constraints",
    "corrections",
    "failures",
    "forms",
    "artifacts",
    "two-topics",
    "workflow",
    "long-task",
]


def _results(recording: Recording) -> List[Dict[str, Any]]:
    """The tool results of the conversation, as the loop stored them."""
    return [json.loads(m["content"]) for m in recording.transcript(LOOP_ALIAS) if m["role"] == "tool"]


def _conversation(name: str) -> Any:
    return Script.load(RECORDINGS.parent / "scripts" / f"{name}.yaml"), Recording.load(RECORDINGS / f"{name}.json.gz")


def test_the_corpus_has_its_ten_conversations():
    assert [path.stem for path in SCRIPTS] == sorted(CASES)
    assert sorted(path.name for path in RECORDINGS.iterdir()) == sorted(f"{name}.json.gz" for name in CASES)


@pytest.mark.parametrize("path", SCRIPTS, ids=lambda path: path.stem)
def test_a_script_binds_to_its_recording(path):
    script = Script.load(path)
    recording = Recording.load(RECORDINGS / f"{script.name}.json.gz")

    facts, follow_ups = asyncio.run(record.check(script, recording))

    assert len(facts) == len(script.probes) and len(follow_ups) == len(script.follow_ups) == 3
    # A recording is of a conversation that went the way its script says, without an error.
    assert not [call for call in recording.calls if call.error]
    # What the user says is a user message, or the answer to a question the loop asked.
    said = [message for message in recording.transcript(LOOP_ALIAS) if message["role"] == "user"]
    replies = [result for result in _results(recording) if result.get("status") == "answered" and "reply" in result]
    assert len(said) + len(replies) == sum(1 for turn in script.turns if turn.say)


# The recordings that are kept although the code has moved on since they were made; none
# while every recording is current.
#
# A change of the simulated skills, of the templates or of what the loop sends (its
# system prompt, a tool's description, the text of a result) makes the test below fail
# for every recording it reaches, and says what differs. Then either record those again,
# which calls the model (about 80 calls a conversation), or name them here with the
# change that outdated them, which does not: a replay reads only the recording, so its
# numbers stay those of the conversation as it was. ``evals.record --check`` goes on
# naming a recording that is listed here.
KNOWN_STALE: Tuple[str, ...] = ()


@pytest.mark.parametrize("name", CASES)
def test_a_recording_is_the_conversation_the_code_gives_now(name):
    """The script, run again on the recorded replies, sends what the recording holds."""
    script, recording = _conversation(name)

    outdated = asyncio.run(record.stale(script, recording))

    if name in KNOWN_STALE:
        assert outdated, f"{name} is the conversation the code gives now: take it out of KNOWN_STALE"
    else:
        assert outdated is None, f"{name}: {outdated}. Record it again or name it in KNOWN_STALE (see its comment)."


def test_only_committed_conversations_are_known_as_stale():
    assert set(KNOWN_STALE) <= set(CASES)


@pytest.mark.parametrize("path", SCRIPTS, ids=lambda path: path.stem)
def test_a_script_asks_what_a_benchmark_needs(path):
    script = Script.load(path)
    stated = [probe for probe in script.probes if probe.source]

    assert 15 <= sum(1 for turn in script.turns if turn.say) <= 45
    assert len(stated) >= 12
    # At least two questions about things the conversation never states.
    assert len(script.probes) - len(stated) >= 2
    assert {probe.category for probe in stated} >= {
        "artifact_id",
        "older_input",
        "result_value",
        "constraint",
        "decision",
        "open_item",
    }


def test_each_conversation_is_the_case_it_stands_for():
    """What sets a case apart is in its recording, not only in its script's comment."""
    statuses = {name: [result.get("status") for result in _results(_conversation(name)[1])] for name in CASES}
    stated = {name: [probe.category for probe in _conversation(name)[0].probes if probe.source] for name in CASES}

    assert stated["redo"].count("older_input") >= 6
    assert stated["constraints"].count("constraint") >= 8
    assert stated["corrections"].count("correction") >= 3
    assert stated["failures"].count("error_fix") >= 8
    assert statuses["failures"].count("failed") >= 4 and statuses["failures"].count("rejected") >= 2
    # Inputs supplied after the model's call: through a form, and as a reply to its question.
    script, _ = _conversation("forms")
    assert sum(1 for turn in script.turns if turn.answers) >= 15 and "answered" in statuses["forms"]
    assert stated["forms"].count("older_input") >= 8

    # More artifacts than a summary's anchors keep.
    _, recording = _conversation("artifacts")
    ids = {a["artifact_id"] for result in _results(recording) for a in result.get("artifacts") or []}
    assert len(ids) > MAX_ANCHORS

    script, recording = _conversation("workflow")
    called = [
        call["function"]["name"]
        for message in recording.transcript(LOOP_ALIAS)
        for call in message.get("tool_calls") or []
    ]
    assert script.workflows and sum(name.startswith("workflow_") for name in called) >= 8
    assert not any(_conversation(name)[0].workflows for name in CASES if name != "workflow")

    # One turn whose own messages are larger than a 32K window's threshold.
    transcript = _conversation("long-task")[1].transcript(LOOP_ALIAS)
    starts = [index for index, message in enumerate(transcript) if message["role"] == "user"]
    sizes = ContextBudget(window=None)
    turns = [sizes.estimate(transcript[a:b]) for a, b in zip(starts, [*starts[1:], len(transcript)])]
    assert max(turns) > ContextBudget(window=32_000).threshold
