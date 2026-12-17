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

No model is called: a recording is read from its file and its script is bound to it.
"""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

import runtime_stub  # noqa: F401  (installs prometheus_api.agent stubs)

from prometheus_api.llm_client.compaction_eval import Recording

from evals import record
from evals.record import LOOP_ALIAS, RECORDINGS, Script

SCRIPTS = sorted((Path(record.__file__).parent / "scripts").glob("*.yaml"))


def test_the_corpus_has_its_pilot_conversations():
    assert [path.stem for path in SCRIPTS] == ["corrections", "screening"]
    assert sorted(path.name for path in RECORDINGS.iterdir()) == ["corrections.json.gz", "screening.json.gz"]


@pytest.mark.parametrize("path", SCRIPTS, ids=lambda path: path.stem)
def test_a_script_binds_to_its_recording(path):
    script = Script.load(path)
    recording = Recording.load(RECORDINGS / f"{script.name}.json.gz")

    facts, follow_ups = asyncio.run(record.check(script, recording))

    assert len(facts) == len(script.probes) and len(follow_ups) == len(script.follow_ups) == 3
    # A recording is of a conversation that went the way its script says, without an error.
    assert not [call for call in recording.calls if call.error]
    replies = [message for message in recording.transcript(LOOP_ALIAS) if message["role"] == "user"]
    assert len(replies) == sum(1 for turn in script.turns if turn.say)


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
