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

"""Compaction records, tool-result stubs and projection (spec 015)."""

from __future__ import annotations

import copy
import random

import pytest

from prometheus_api.llm_client import (
    CompactionFailed,
    CompactionRecord,
    Compactor,
    ContextBudget,
    is_summary_message,
    message_groups,
    project,
    stub_tool_results,
    summary_message,
)
from prometheus_api.llm_client.compaction import MAX_ANCHORS, SUMMARY_HEADER, merge_anchors

IMAGE = {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}
# About 4,000 tokens at four characters per token.
LONG = "Peak temperature 612 K\n" + "node data " * 1_600


def _system() -> dict:
    return {"role": "system", "content": "You are an engineering assistant."}


def _user(text: str = "next") -> dict:
    return {"role": "user", "content": text}


def _answer(text: str = "Done.") -> dict:
    return {"role": "assistant", "content": text}


def _call(call_id: str, tool: str = "run_thermal", results: tuple[str, ...] = (LONG,)) -> list:
    calls = [
        {
            "id": f"{call_id}-{n}",
            "type": "function",
            "function": {"name": tool, "arguments": '{"mesh": "deeplynx://o/1/items/7"}'},
        }
        for n in range(len(results))
    ]
    return [
        {"role": "assistant", "content": None, "tool_calls": calls},
        *(
            {"role": "tool", "tool_call_id": call["id"], "content": result}
            for call, result in zip(calls, results)
        ),
    ]


def assert_valid(messages: list) -> None:
    """A list a provider accepts (design section 6.4)."""
    pending: list[str] = []
    first = next((m for m in messages if m["role"] != "system"), None)
    assert first is None or first["role"] == "user", "the first message must be a user message"
    for message in messages:
        if message["role"] == "tool":
            assert message["tool_call_id"] in pending, "tool result without its call before it"
            pending.remove(message["tool_call_id"])
        else:
            assert not pending, f"calls left unanswered: {pending}"
            pending = [call["id"] for call in message.get("tool_calls") or []]
        content = message.get("content")
        assert content not in ("", []), "empty content"
        assert content is not None or message.get("tool_calls"), "no content and no tool calls"
    assert not pending, f"calls left unanswered: {pending}"


def test_a_summary_message_is_a_user_message_with_string_content():
    message = summary_message("## Goal\nMesh the valve.")

    assert message["role"] == "user" and isinstance(message["content"], str)
    assert message["content"].startswith(SUMMARY_HEADER) and "## Goal" in message["content"]
    assert is_summary_message(message)
    assert not is_summary_message(_user("[CONTEXT SUMMARY is a phrase I typed"))
    assert not is_summary_message({"role": "assistant", "content": message["content"]})
    assert not is_summary_message({"role": "user", "content": [IMAGE]})


def test_tool_results_become_one_line_stubs():
    messages = [_user(), *_call("a")]
    before = copy.deepcopy(messages)

    stubs = stub_tool_results(messages, message_groups(messages))

    assert stubs == {2: "[run_thermal] Peak temperature 612 K"}
    assert messages == before  # nothing is changed in place, arguments included


def test_the_caller_can_word_the_stub():
    messages = [_user(), *_call("a", tool="corrosion_rate")]

    def describe(tool, message):
        return f"FAILED: {len(message['content'])} characters of solver output"

    stubs = stub_tool_results(messages, message_groups(messages), describe_result=describe)

    assert stubs == {2: f"[corrosion_rate] FAILED: {len(LONG)} characters of solver output"}


def test_a_repeated_result_points_at_the_first_and_every_call_keeps_a_result():
    messages = [
        _user(),
        *_call("a", results=(LONG, LONG)),
        *_call("b", tool="other", results=(LONG,)),
    ]

    stubs = stub_tool_results(messages, message_groups(messages))

    assert stubs[2] == "[run_thermal] Peak temperature 612 K"
    assert stubs[3] == "[run_thermal] same result as above"
    assert stubs[5] == "[other] Peak temperature 612 K"  # another tool: not the same result
    projected = project(messages, CompactionRecord(1, 0, None, stubs=stubs))
    assert_valid(projected)
    assert len(projected) == len(messages)


def test_stubs_are_stable_and_never_longer_than_the_result():
    messages = [_user(), *_call("a", results=("ok", "[run_thermal] Peak temperature 612 K"))]

    assert stub_tool_results(messages, message_groups(messages)) == {}


def test_images_of_stubbed_groups_become_a_placeholder():
    render = {"role": "user", "content": [{"type": "text", "text": "img-3"}, IMAGE, IMAGE]}
    messages = [render, {"role": "user", "content": [{"type": "text", "text": "no image"}]}]

    assert stub_tool_results(messages, message_groups(messages)) == {0: "img-3\n[2 images omitted]"}


def test_only_the_given_groups_are_stubbed():
    messages = [_user(), *_call("a"), *_call("b")]
    groups = message_groups(messages)

    assert list(stub_tool_results(messages, groups[:2])) == [2]


def test_anchors_keep_ids_uris_and_tool_names():
    result = '{"status": "completed", "artifacts": [{"artifact_id": "a1b2", "uri": "deeplynx://o/1/items/42"}]}'
    nested = '{"result": "{\\"artifact_id\\": \\"c3d4\\"}"}'
    messages = [
        _user(),
        *_call("a", results=(result,)),
        *_call("b", tool="mesh", results=(nested,)),
    ]

    anchors = merge_anchors(
        messages, message_groups(messages), {"artifact_ids": ["old"], "tools": ["mesh"]}
    )

    assert anchors == {
        "artifact_ids": ["old", "a1b2", "c3d4"],
        "uris": ["deeplynx://o/1/items/42", "deeplynx://o/1/items/7"],
        "tools": ["run_thermal", "mesh"],
    }


def test_anchors_keep_the_newest_hundred_of_each_kind():
    results = tuple(f'{{"artifact_id": "id-{n}"}}' for n in range(MAX_ANCHORS + 5))
    messages = _call("a", results=results)

    anchors = merge_anchors(messages, message_groups(messages), {"artifact_ids": ["oldest"]})

    assert len(anchors["artifact_ids"]) == MAX_ANCHORS
    assert anchors["artifact_ids"][0] == "id-5" and anchors["artifact_ids"][-1] == "id-104"


def test_projection_replaces_the_head_with_the_summary():
    messages = [_system(), _user("task"), *_call("a"), _user("old"), *_call("b"), _user("new")]
    record = CompactionRecord(
        generation=2,
        based_on=1,
        summary="## Goal\nx",
        covered=(2, 3, 4),
        stubs={6: "[t] s"},
        insert_at=1,
    )

    projected = project(messages, record)

    assert [m["role"] for m in projected] == ["system", "user", "user", "assistant", "tool", "user"]
    assert is_summary_message(projected[1])
    assert projected[4] == {**messages[6], "content": "[t] s"}
    # Everything untouched is the same object: agents recognise pinned messages by identity.
    assert (
        projected[0] is messages[0] and projected[2] is messages[1] and projected[5] is messages[7]
    )
    assert messages[6]["content"] == LONG
    assert_valid(projected)


def test_projection_replaces_an_earlier_summary_and_keeps_string_content():
    messages = [_system(), summary_message("old"), _user("q"), *_call("a")]

    projected = project(messages, CompactionRecord(2, 1, "new", insert_at=1))

    assert [is_summary_message(m) for m in projected] == [False, True, False, False, False]
    assert "new" in projected[1]["content"] and "old" not in projected[1]["content"]


def test_projection_without_a_summary_only_applies_stubs():
    messages = [_user(), *_call("a")]

    projected = project(messages, CompactionRecord(1, 0, None, stubs={2: "[t] s"}))

    assert len(projected) == 3 and not any(is_summary_message(m) for m in projected)


def test_projection_appends_a_summary_placed_past_the_end():
    assert is_summary_message(project([_system()], CompactionRecord(1, 0, "s", insert_at=1))[-1])


def test_projection_of_random_transcripts_stays_valid():
    rng = random.Random(15)
    for _ in range(300):
        messages = [_system(), _user("task")]
        for step in range(rng.randint(1, 12)):
            kind = rng.choice(["call", "call", "parallel", "answer", "image"])
            if kind == "answer":
                messages += [_answer(), _user(f"q{step}")]
            elif kind == "image":
                messages += [
                    *_call(f"c{step}"),
                    {"role": "user", "content": [{"type": "text", "text": "r"}, IMAGE]},
                ]
            else:
                messages += _call(f"c{step}", results=(LONG,) * (3 if kind == "parallel" else 1))
        groups = message_groups(messages)
        pinned = {0, 1} | ({rng.randrange(len(messages))} if rng.random() < 0.3 else set())
        candidates = [g for g in groups[: rng.randint(0, len(groups))] if not pinned & set(g)]
        covered = [g for g in candidates if rng.random() < 0.7]
        kept = [g for g in candidates if g not in covered]
        record = CompactionRecord(
            generation=1,
            based_on=0,
            summary="## Goal\nx" if covered else None,
            covered=tuple(index for group in covered for index in group),
            stubs=stub_tool_results(messages, kept),
            insert_at=2,
        )

        projected = project(messages, record)

        assert_valid(projected)
        assert all(projected[position] is messages[position] for position in (0, 1))
        assert len(projected) == len(messages) - len(record.covered) + bool(covered)


def test_the_head_excludes_fixed_ineligible_and_tail_groups(monkeypatch):
    messages = [
        _system(),
        _user("task"),
        summary_message("earlier"),
        *_call("a"),
        *_call("pending"),
        _user("reference images"),
        *_call("b"),
        *_call("tail"),
    ]
    budget = ContextBudget(window=None)
    monkeypatch.setattr(ContextBudget, "estimate", lambda self, messages, **kwargs: 5_000)

    def pinned(index, message):
        return index == 1 or message.get("content") == "reference images"

    def eligible(index, message):
        return "pending" not in str(message.get("tool_call_id") or message.get("tool_calls"))

    head = Compactor(pinned=pinned).head_groups(messages, budget, eligible)

    # Not the system prompt, the pinned task, the earlier summary, the pending call,
    # the pinned images or the newest group.
    assert head == [range(3, 5), range(8, 10)]


@pytest.mark.asyncio
async def test_stubs_alone_are_a_compaction_when_they_fit():
    messages = [_system(), _user("task"), *_call("a"), *_call("b"), _answer(), _user("new")]
    budget = ContextBudget(window=9_000, reserve_output=1_000)
    previous = CompactionRecord(generation=3, based_on=2, summary="## Goal\nx", ineffective=1)
    before = copy.deepcopy(messages)

    record = await Compactor(keep_last_exchange=True).compact(
        messages, budget=budget, previous=previous
    )

    assert (record.generation, record.based_on) == (4, 3)
    assert record.summary == "## Goal\nx" and record.covered == ()
    assert set(record.stubs) == {3, 5} and record.insert_at == 1
    assert record.ineffective == 1
    assert record.anchors["tools"] == ["run_thermal"]
    assert record.tokens_after < record.tokens_before
    assert record.tokens_after <= budget.threshold < record.tokens_before
    assert messages == before
    assert_valid(project(messages, record))


@pytest.mark.asyncio
async def test_the_first_record_takes_its_summary_from_the_list():
    messages = [summary_message("## Goal\nfrom the list"), *_call("a"), *_call("b"), _user("new")]

    record = await Compactor().compact(
        messages, budget=ContextBudget(window=9_000, reserve_output=1_000)
    )

    assert (record.generation, record.based_on) == (1, 0)
    assert record.summary == "## Goal\nfrom the list" and record.insert_at == 0


@pytest.mark.asyncio
async def test_nothing_eligible_is_a_failed_compaction():
    messages = [_system(), _user("task"), *_call("a")]

    with pytest.raises(CompactionFailed, match="Nothing to compact"):
        await Compactor().compact(messages, budget=ContextBudget(window=200_000))
    with pytest.raises(CompactionFailed, match="Nothing to compact"):
        await Compactor().compact(
            [*messages, *_call("b")], budget=ContextBudget(window=None), eligible=lambda i, m: False
        )


@pytest.mark.asyncio
@pytest.mark.parametrize("window", [None, 1_200])
async def test_stubs_that_do_not_fit_need_a_summary(window):
    messages = [_system(), _user("task " * 2_000), *_call("a"), *_call("b"), _user("new")]

    with pytest.raises(CompactionFailed, match="a summary is needed"):
        await Compactor().compact(
            messages,
            budget=ContextBudget(window=window, reserve_output=0),
            eligible=lambda index, message: index != 1,
        )
