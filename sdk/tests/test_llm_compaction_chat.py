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

"""``Compactor.chat``: the loop helper that keeps a message list in its budget (spec 015)."""

from __future__ import annotations

import copy
import logging
from dataclasses import replace

import pytest

from prometheus_api.llm_client import (
    ChatResponse,
    Compactor,
    ContextBudget,
    LLMContextWindowError,
    is_summary_message,
)
from prometheus_api.llm_client.compaction import SUMMARY_OUTPUT_TOKENS

SUMMARY = "## Goal\nMesh the valve."
# Each about 4,000 tokens at four characters per token.
RESULT = "Peak temperature 612 K\n" + "node data " * 1_600
NOTE = "note " * 3_200
# threshold 14,000, hard limit 18,000, tail 7,000 tokens at most (see ``tail_for``).
BUDGET = ContextBudget(window=20_000, reserve_output=0)
UNKNOWN = ContextBudget(window=None)


def _response(text: str = "ok", prompt_tokens: int | None = None) -> ChatResponse:
    usage = None if prompt_tokens is None else {"prompt_tokens": prompt_tokens}
    return ChatResponse(text=text, model_alias="vision", provider_model=None, usage=usage, raw=None)


def _overflow() -> LLMContextWindowError:
    return LLMContextWindowError("prompt is too long", status_code=400, detail="too long")


class Counts:
    """A scripted answer of a provider that counts *ratio* tokens for each token of the
    local estimate of the request, as a real one does with a steady ratio of its own."""

    def __init__(self, ratio: float) -> None:
        self.ratio = ratio


class LoopLLM:
    """Stands in for ``AsyncLLMClient``.

    *loop* scripts the answers to the loop's own calls (a response, a ``Counts`` or an
    exception, then plain answers); *summary* is the summariser's text or the exception
    it raises.
    """

    def __init__(
        self, *loop: ChatResponse | Counts | Exception, summary: str | Exception = SUMMARY
    ) -> None:
        self.loop = list(loop)
        self.summary = summary
        self.sent: list[list] = []
        self.kwargs: list[dict] = []
        self.summaries: list[str] = []
        self.summary_kwargs: list[dict] = []

    async def chat(self, messages, **kwargs):
        if "<transcript>" in str(messages[-1].get("content")):
            self.summaries.append(messages[-1]["content"])
            self.summary_kwargs.append(kwargs)
            if isinstance(self.summary, Exception):
                raise self.summary
            return _response(self.summary)
        self.sent.append(messages)
        self.kwargs.append(kwargs)
        step = self.loop.pop(0) if self.loop else _response()
        if isinstance(step, Exception):
            raise step
        if isinstance(step, Counts):
            local = UNKNOWN.estimate(messages, tools=kwargs.get("tools"))
            return _response(prompt_tokens=round(step.ratio * local))
        return step


def _task() -> list:
    return [
        {"role": "system", "content": "You are an engineering assistant."},
        {"role": "user", "content": "Mesh the valve."},
    ]


def _note() -> dict:
    return {"role": "user", "content": NOTE}


def _call(call_id: str) -> list:
    call = {"id": call_id, "type": "function", "function": {"name": "mesh", "arguments": "{}"}}
    return [
        {"role": "assistant", "content": None, "tool_calls": [call]},
        {"role": "tool", "tool_call_id": call_id, "content": RESULT},
    ]


def _go() -> dict:
    return {"role": "user", "content": "go on"}


def _small() -> dict:
    """A user message of 1,005 tokens: six of them fill the tail, so one more leaves a head."""
    return {"role": "user", "content": "note " * 800}


def _compactor(llm: LoopLLM, **kwargs) -> Compactor:
    return Compactor(llm, model="vision", pinned=lambda index, message: index == 1, **kwargs)


async def test_a_list_inside_the_budget_is_sent_as_it_is():
    messages = [*_task(), *_call("a"), _go()]
    llm = LoopLLM(_response("done"))
    tools = [{"type": "function", "function": {"name": "mesh", "parameters": {}}}]

    response = await _compactor(llm).chat(
        messages, budget=BUDGET, tools=tools, tool_choice="auto", temperature=0
    )

    assert response.text == "done" and llm.summaries == []
    assert llm.sent[0] is messages
    assert llm.kwargs == [
        {"model": "vision", "tools": tools, "tool_choice": "auto", "temperature": 0}
    ]


async def test_a_list_over_the_threshold_is_stubbed_in_place_without_a_summary():
    """Covers BEH-015-14."""
    messages = [*_task(), *_call("a"), *_call("b"), *_call("c"), *_call("d"), _go()]
    before = list(messages)
    llm = LoopLLM()
    compactor = _compactor(llm)
    assert BUDGET.over_threshold(BUDGET.estimate(messages))

    await compactor.chat(messages, budget=BUDGET)

    # The loop's own list was changed, not replaced, and it is what the model got.
    assert llm.sent[0] is messages and llm.summaries == []
    assert [m["content"] for m in messages if m["role"] == "tool"] == [
        "[mesh] Peak temperature 612 K",
        "[mesh] same result as above",
        "[mesh] same result as above",
        RESULT,
    ]
    # Only the stubbed results are new objects; the originals were not written to.
    assert [new is old for new, old in zip(messages, before)] == [
        index not in (3, 5, 7) for index in range(len(before))
    ]
    assert before[3]["content"] == RESULT
    assert compactor.record.generation == 1 and compactor.record.covered == ()
    assert not BUDGET.over_threshold(BUDGET.estimate(messages))


async def test_a_summary_replaces_the_head_in_place_and_the_next_one_updates_it():
    messages = [*_task(), _note(), _note(), _note(), _note(), _go()]
    task, newest_note, go = messages[1], messages[5], messages[6]
    llm = LoopLLM()
    compactor = _compactor(llm, state_digest=lambda: "2 meshes saved")

    await compactor.chat(messages, budget=BUDGET)

    assert llm.sent[0] is messages and len(llm.summaries) == 1
    assert [is_summary_message(m) for m in messages] == [False, False, True, False, False]
    # The pinned task and the tail are the loop's own objects, in their places.
    assert messages[1] is task and messages[3] is newest_note and messages[4] is go
    assert messages[2]["content"].count("## State\n2 meshes saved") == 1
    assert compactor.record.generation == 1 and compactor.record.covered == (2, 3, 4)

    messages += [_note(), _note(), _note(), _go()]
    await compactor.chat(messages, budget=BUDGET)

    # One summary message, rewritten from the previous summary: summaries never stack.
    assert f"<previous-summary>\n{SUMMARY}\n</previous-summary>" in llm.summaries[1]
    assert "CONTEXT SUMMARY" not in llm.summaries[1]
    assert sum(is_summary_message(m) for m in messages) == 1 and messages[1] is task
    assert (compactor.record.generation, compactor.record.based_on) == (2, 1)


async def test_the_reported_prompt_tokens_anchor_the_next_estimate():
    messages = [*_task(), *_call("a"), *_call("b"), *_call("c"), _go()]
    # The provider counts 15,000 tokens where the local estimate sees about 12,000.
    llm = LoopLLM(_response(prompt_tokens=15_000), _response(prompt_tokens=5_000))
    compactor = _compactor(llm)
    assert not BUDGET.over_threshold(BUDGET.estimate(messages))

    await compactor.chat(messages, budget=BUDGET)
    assert compactor.record is None

    messages.append(_go())
    await compactor.chat(messages, budget=BUDGET)

    assert compactor.record is not None and set(compactor.record.stubs) == {3, 5}
    # A compaction drops the anchor: 15,000 no longer describes this list.
    messages.append(_go())
    await compactor.chat(messages, budget=BUDGET)
    assert compactor.record.generation == 1 and len(llm.sent) == 3


async def test_compacting_in_place_between_calls_drops_the_anchor():
    messages = [*_task(), *_call("a"), *_call("b"), *_call("c"), _go()]
    llm = LoopLLM(_response(prompt_tokens=13_000))
    compactor = _compactor(llm)
    await compactor.chat(messages, budget=BUDGET)

    # The loop compacts at a point of its own choosing, for example a kernel restart.
    assert await compactor.compact_in_place(messages, budget=BUDGET, force_summary=True)
    messages += [_go(), _go(), _go(), _note()]
    assert len(messages) > 9 and not BUDGET.over_threshold(BUDGET.estimate(messages))

    await compactor.chat(messages, budget=BUDGET)

    # 13,000 counted the nine messages of the old list; adding to it would compact again.
    assert compactor.record.generation == 1 and llm.sent[1] is messages


async def test_a_failed_compaction_over_the_hard_limit_stubs_a_copy(caplog):
    messages = [*_task(), _note(), _note(), _note(), *_call("a"), *_call("b"), *_call("c"), _go()]
    before = copy.deepcopy(messages)
    # The stubbed copy is smaller than the list, and that is all its reported usage describes.
    llm = LoopLLM(Counts(1), summary="")
    compactor = _compactor(llm)
    assert BUDGET.over_hard_limit(BUDGET.estimate(messages))

    with caplog.at_level(logging.WARNING, logger="prometheus_api.llm_client"):
        await compactor.chat(messages, budget=BUDGET)

    assert "Context compaction failed: The summary call returned no text" in caplog.text
    assert len(llm.summaries) == 1 and compactor.record is None
    # The model got a copy with the older results stubbed; the loop's list is untouched.
    (sent,) = llm.sent
    assert sent is not messages and messages == before
    assert [m["content"] for m in sent if m["role"] == "tool"] == [
        "[mesh] Peak temperature 612 K",
        "[mesh] same result as above",
        RESULT,
    ]
    assert sent[1] is messages[1] and sent[-1] is messages[-1]
    # The provider counted what it was sent, so the copy calibrates the later estimates.
    assert compactor.calibration == 1.0

    # The usage of a stubbed copy says nothing about the list, so it is not an anchor:
    # the next call estimates the whole list again. One short message more is too little
    # to try the summary again, so the list is only stubbed.
    messages.append(_go())
    await compactor.chat(messages, budget=BUDGET)
    assert len(llm.summaries) == 1
    assert llm.sent[1] is not messages and llm.sent[1][6]["content"].startswith("[mesh] ")

    # A note of 4,005 tokens is more than the 3,500 a failed compaction waits for.
    messages.append(_note())
    await compactor.chat(messages, budget=BUDGET)
    assert len(llm.summaries) == 2 and llm.sent[2] is not messages
    assert messages[:-2] == before


async def test_an_overflow_summarises_and_retries_once():
    """Covers BEH-015-15."""
    messages = [*_task(), *_call("a"), *_call("b"), *_call("c"), *_call("d"), _go()]
    llm = LoopLLM(_overflow(), _response("recovered"))
    compactor = _compactor(llm)

    # The window is unknown, so nothing is compacted before the call.
    response = await compactor.chat(messages, budget=UNKNOWN)

    assert response.text == "recovered"
    assert len(llm.sent) == 2 and len(llm.summaries) == 1
    assert llm.sent[1] is messages and is_summary_message(messages[2])
    # An unknown window keeps the newest 8,000 tokens: the last call and the request.
    assert compactor.record.covered == (2, 3, 4, 5, 6, 7)


@pytest.mark.parametrize(
    ("window", "limit"), [(None, {}), (1_000_000, {"max_tokens": SUMMARY_OUTPUT_TOKENS})]
)
async def test_a_threshold_in_tokens_compacts_long_before_the_window_is_full(window, limit):
    """Covers BEH-015-19."""
    messages = [*_task(), _note(), _note(), _note(), _note(), _go()]
    llm = LoopLLM()
    compactor = _compactor(llm)
    # The trigger of ``BUDGET``, as a loop's own setting instead of a small window.
    budget = ContextBudget(window=window, reserve_output=0, threshold_tokens=14_000)

    await compactor.chat(messages, budget=budget)

    # No refusal of the provider was needed, and the list is the one that was sent.
    assert llm.sent == [messages] and len(llm.summaries) == 1
    assert [is_summary_message(m) for m in messages] == [False, False, True, False, False]
    assert not budget.over_threshold(budget.estimate(messages))
    # An output limit needs a window to take it from.
    assert llm.summary_kwargs == [{"model": "vision", **limit}]


async def test_an_overflow_summarises_even_when_the_list_is_inside_the_budget():
    messages = [*_task(), *_call("a"), *_call("b"), *_call("c"), *_call("d"), _go()]
    llm = LoopLLM(_overflow())
    compactor = _compactor(llm)
    # The configured window is far larger than what the provider accepts.
    roomy = ContextBudget(window=200_000, reserve_output=0)

    await compactor.chat(messages, budget=roomy)

    # Stubs alone would satisfy this budget, which the provider has just proved wrong.
    assert len(llm.sent) == 2 and len(llm.summaries) == 1
    assert compactor.record.covered == (2, 3, 4, 5) and compactor.record.stubs == {}
    assert "[tool] [mesh] Peak temperature 612 K" in llm.summaries[0]


async def test_an_overflow_after_stubbing_summarises_what_is_left():
    messages = [*_task(), _note(), _note(), *_call("a"), *_call("b"), *_call("c"), _go()]
    llm = LoopLLM(_overflow())
    compactor = _compactor(llm)

    await compactor.chat(messages, budget=BUDGET)

    # Before the call the stubs were enough; the overflow then summarised the notes.
    assert len(llm.sent) == 2 and len(llm.summaries) == 1
    assert (compactor.record.generation, compactor.record.based_on) == (2, 1)
    assert compactor.record.covered == (2, 3) and is_summary_message(messages[2])
    assert messages[4]["content"] == "[mesh] Peak temperature 612 K"


async def test_a_second_overflow_is_raised():
    messages = [*_task(), *_call("a"), *_call("b"), *_call("c"), _go()]
    llm = LoopLLM(_overflow(), _overflow())

    with pytest.raises(LLMContextWindowError):
        await _compactor(llm).chat(messages, budget=UNKNOWN)

    assert len(llm.sent) == 2 and len(llm.summaries) == 1


async def test_an_overflow_with_nothing_to_take_out_is_raised_at_once():
    messages = [*_task(), _go()]
    llm = LoopLLM(_overflow())

    with pytest.raises(LLMContextWindowError):
        await _compactor(llm).chat(messages, budget=UNKNOWN)

    assert len(llm.sent) == 1 and llm.summaries == []


async def test_an_overflow_after_a_failed_summary_retries_with_a_stubbed_copy():
    messages = [*_task(), *_call("a"), *[_note() for _ in range(8)], *_call("b"), _go()]
    before = copy.deepcopy(messages)
    llm = LoopLLM(_overflow(), _response("recovered", prompt_tokens=9_000), summary="")
    compactor = _compactor(llm)
    # threshold 35,000, hard limit 45,000: over the first, under the second.
    budget = ContextBudget(window=50_000, reserve_output=0)
    tokens = budget.estimate(messages)
    assert budget.over_threshold(tokens) and not budget.over_hard_limit(tokens)

    response = await compactor.chat(messages, budget=budget)

    # One summary attempt before the call, and not a second one for the retry.
    assert response.text == "recovered" and len(llm.summaries) == 1
    assert llm.sent[0] is messages and llm.sent[1] is not messages
    assert llm.sent[1][3]["content"] == "[mesh] Peak temperature 612 K"
    assert messages == before and compactor.record is None


async def test_a_provider_error_of_the_summary_call_does_not_fail_the_loop(caplog):
    messages = [*_task(), _note(), _note(), _note(), _note(), _go()]
    before = copy.deepcopy(messages)
    # The head is too large for the summariser itself.
    llm = LoopLLM(_response("carried on"), summary=_overflow())

    with caplog.at_level(logging.WARNING, logger="prometheus_api.llm_client"):
        response = await _compactor(llm).chat(messages, budget=BUDGET)

    assert response.text == "carried on" and len(llm.sent) == 1
    assert "Context compaction failed: prompt is too long" in caplog.text
    assert messages == before


async def test_an_overflow_of_a_stubbed_copy_is_raised_without_a_retry():
    messages = [*_task(), _note(), _note(), _note(), *_call("a"), *_call("b"), *_call("c"), _go()]
    llm = LoopLLM(_overflow(), summary="")

    with pytest.raises(LLMContextWindowError):
        await _compactor(llm).chat(messages, budget=BUDGET)

    assert len(llm.sent) == 1 and len(llm.summaries) == 1


async def test_a_compaction_that_does_not_help_waits_for_the_list_to_grow():
    """Covers REQ-015-11."""
    messages = [*_task(), *(_small() for _ in range(15))]
    # The provider counts four tokens for each one of the estimate. So after the
    # compaction, which leaves about 6,100 by the estimate, it still reports a prompt
    # above the threshold of 14,000.
    llm = LoopLLM(Counts(4), Counts(4))
    compactor = _compactor(llm)
    assert BUDGET.retry_tokens == 3_500

    await compactor.chat(messages, budget=BUDGET)
    assert len(llm.summaries) == 1 and compactor.calibration == 4.0
    # Exactly 3,500 of the provider's tokens more is not above the mark: no compaction.
    messages.append({"role": "user", "content": "x" * 3_480})
    assert BUDGET.estimate(messages[-1:]) == 875
    await compactor.chat(messages, budget=BUDGET)
    assert len(llm.summaries) == 1 and len(llm.sent) == 2
    # 28 more are.
    messages.append(_go())
    await compactor.chat(messages, budget=BUDGET)
    assert len(llm.summaries) == 2 and len(llm.sent) == 3


async def test_an_overflow_does_not_wait_and_a_compaction_that_helps_ends_the_wait():
    messages = [*_task(), *(_small() for _ in range(15))]
    # The provider counts four tokens for each one of the estimate, as above.
    llm = LoopLLM(Counts(4), _overflow(), Counts(4))
    compactor = _compactor(llm)
    await compactor.chat(messages, budget=BUDGET)

    # 28 tokens more are under the mark (the reported 24,400 or so, plus 3,500), so the
    # call goes out as it is. The provider refuses it, and the recovery summarises
    # whatever the mark says.
    messages.append(_go())
    await compactor.chat(messages, budget=BUDGET)
    assert len(llm.summaries) == 2 and len(llm.sent) == 3

    # That compaction got the list under the threshold (about 4,300), so there is no
    # mark any more: 16,400 tokens are compacted, although they are under the old mark.
    messages += [_small(), _small(), _small()]
    await compactor.chat(messages, budget=BUDGET)
    assert len(llm.summaries) == 3


async def test_a_list_with_nothing_to_compact_yet_is_not_a_failed_compaction(caplog):
    # One newest message above the threshold: it is the tail, so there is no head.
    messages = [*_task(), {"role": "user", "content": NOTE * 4}]
    llm = LoopLLM()
    compactor = _compactor(llm)
    assert BUDGET.over_threshold(BUDGET.estimate(messages))

    with caplog.at_level(logging.WARNING, logger="prometheus_api.llm_client"):
        for _ in range(3):
            await compactor.chat(messages, budget=BUDGET)
    assert llm.summaries == [] and caplog.text == ""

    # Once the list has a head, it is compacted: the three calls above cost nothing.
    messages += [_note(), _go()]
    await compactor.chat(messages, budget=BUDGET)
    assert len(llm.summaries) == 1 and compactor.record.covered == (2,)


async def test_without_usage_the_estimate_decides_whether_a_compaction_helped():
    """Covers REQ-015-11."""
    messages = [*_task(), _note(), _note(), _note(), _note()]
    # A summary of 11,250 tokens and the newest note, which is always kept, are over the threshold.
    llm = LoopLLM(summary="word " * 9_000)
    compactor = _compactor(llm)

    await compactor.chat(messages, budget=BUDGET)
    # About 15,300 tokens by the estimate, so the next compaction waits for 3,500 more.
    messages.append(_go())
    await compactor.chat(messages, budget=BUDGET)
    assert len(llm.summaries) == 1 and len(llm.sent) == 2
    messages.append(_note())
    await compactor.chat(messages, budget=BUDGET)
    assert len(llm.summaries) == 2


# --- calibration: the provider's tokens per locally counted token ---------------------


async def test_each_call_calibrates_the_estimates_of_the_next():
    """BEH-015-20: the provider counts twice the local estimate."""
    tools = _bulky(1_000)
    messages = [*_task(), _go()]
    llm = LoopLLM(Counts(2), Counts(2))
    compactor = _compactor(llm)
    assert compactor.calibration is None

    # About 1,050 tokens by the estimate, for which the provider reports twice that.
    reported = 2 * BUDGET.estimate(messages, tools=tools)
    await compactor.chat(messages, budget=BUDGET, tools=tools)
    assert compactor.calibration == 2.0 and compactor.record is None

    # Two notes are 8,010 tokens by the estimate and 16,020 for the provider. Added to
    # the reported count as they are, they would stay under the threshold of 14,000.
    messages += [_note(), _note()]
    assert reported + BUDGET.estimate(messages[3:]) < BUDGET.threshold
    await compactor.chat(messages, budget=BUDGET, tools=tools)
    assert len(llm.summaries) == 1 and compactor.record.generation == 1


async def test_a_calibration_shortens_the_tail_and_counts_the_summary_in_provider_tokens():
    messages = [*_task(), *(_small() for _ in range(9))]
    llm = LoopLLM(Counts(2))
    compactor = _compactor(llm)
    await compactor.chat(messages, budget=BUDGET)
    assert compactor.calibration == 2.0 and compactor.record is None

    doubled = replace(BUDGET, calibration=2.0)
    record = await compactor.compact(messages, budget=doubled, force_summary=True)
    plain = await compactor.compact(messages, budget=BUDGET, force_summary=True)

    # The tail of 7,000 less what stays holds six notes of 1,005 by the estimate, and
    # three once each counts 2,010.
    assert (len(plain.covered), len(record.covered)) == (3, 6)
    assert record.tokens_before == 2 * plain.tokens_before


async def test_compact_in_place_uses_the_calibration_of_the_last_call():
    messages = [*_task(), *(_small() for _ in range(9))]
    llm = LoopLLM(Counts(2))
    compactor = _compactor(llm)
    await compactor.chat(messages, budget=BUDGET)

    assert await compactor.compact_in_place(messages, budget=BUDGET, force_summary=True)

    assert len(compactor.record.covered) == 6
    assert compactor.record.tokens_before == 2 * BUDGET.estimate(
        [*_task(), *(_small() for _ in range(9))]
    )


async def test_a_call_without_usage_keeps_the_calibration_and_a_stubbed_copy_sets_it():
    messages = [*_task(), _note(), _go()]
    llm = LoopLLM(_response(), Counts(2), _response())
    compactor = _compactor(llm)

    # Nothing is learned from a call that reports no usage, not even the budget's own.
    await compactor.chat(messages, budget=replace(BUDGET, calibration=1.5))
    assert compactor.calibration is None
    await compactor.chat(messages, budget=BUDGET)
    await compactor.chat(messages, budget=BUDGET)
    assert compactor.calibration == 2.0

    # A copy that is sent stubbed anchors nothing, and still says what the provider counts.
    stubbed = [*_task(), _note(), _note(), _note(), *_call("a"), *_call("b"), *_call("c"), _go()]
    llm = LoopLLM(Counts(3), summary="")
    compactor = _compactor(llm)
    await compactor.chat(stubbed, budget=BUDGET)
    assert llm.sent[0] is not stubbed and compactor._anchor is None
    assert compactor.calibration == 3.0


async def test_the_calibration_of_the_compactor_replaces_the_budgets():
    messages = [*_task(), _note(), _go()]
    llm = LoopLLM(Counts(2))
    compactor = _compactor(llm)
    # A loop that kept a calibration from an earlier run starts with it.
    started = ContextBudget(window=20_000, reserve_output=0, calibration=4.0)

    # 4,035 by the estimate is 16,140 at four to one: compacted before the first call.
    await compactor.chat([*messages, _note(), _go()], budget=started)
    assert len(llm.summaries) == 1 and compactor.calibration == 2.0

    # From then on the compactor's own calibration counts, not the budget's.
    await compactor.chat(messages, budget=started)
    assert len(llm.summaries) == 1


async def test_a_calibration_can_show_that_the_floor_is_above_the_threshold(caplog):
    """Covers REQ-015-29."""
    # The system prompt, the task and two pinned notes: 8,033 tokens by the estimate.
    messages = [*_task(), _note(), _note(), _note(), _note(), _go()]
    llm = LoopLLM(Counts(2), Counts(2))
    compactor = Compactor(llm, model="vision", pinned=lambda index, message: index < 4)

    with caplog.at_level(logging.WARNING, logger="prometheus_api.llm_client"):
        await compactor.chat(messages, budget=BUDGET)
        assert len(llm.summaries) == 1 and "Context compaction is off" not in caplog.text
        # The provider counts twice that, so the floor alone is 16,066: over 14,000.
        # A note is more than the list has to grow before another try.
        messages.append(_note())
        await compactor.chat(messages, budget=BUDGET)

    assert caplog.text.count("Context compaction is off") == 1
    assert "take 16066 tokens, the threshold is 14000" in caplog.text
    assert len(llm.summaries) == 1


async def test_a_floor_above_the_threshold_turns_compaction_off_and_warns_once(caplog):
    """Covers REQ-015-29."""
    messages = [*_task(), _note(), _note(), _note(), _note(), *_call("a"), *_call("b"), _go()]
    llm = LoopLLM(Counts(1.1), Counts(1.2))
    compactor = Compactor(llm, model="vision", pinned=lambda index, message: index < 6)

    with caplog.at_level(logging.WARNING, logger="prometheus_api.llm_client"):
        await compactor.chat(messages, budget=BUDGET)
        messages.append(_go())
        await compactor.chat(messages, budget=BUDGET)

    assert caplog.text.count("Context compaction is off") == 1
    assert llm.summaries == [] and compactor.record is None
    # Over the hard limit, each call still gets its older tool results stubbed.
    assert [sent[7]["content"] for sent in llm.sent] == ["[mesh] Peak temperature 612 K"] * 2
    assert messages[7]["content"] == RESULT


def _bulky(tokens: int) -> list:
    """Tool schemas of about *tokens* tokens."""
    description = "d" * (4 * tokens)
    return [{"type": "function", "function": {"name": "mesh", "description": description}}]


async def test_the_tools_of_the_call_count_against_the_tail_of_a_stubbed_copy():
    # 15,041 tokens of tools and task are over the threshold: no compaction, and no room
    # for a tail beyond the newest group.
    messages = [*_task(), *_call("a"), _go()]
    llm = LoopLLM()
    tools = _bulky(15_000)
    assert BUDGET.over_hard_limit(BUDGET.estimate(messages, tools=tools))
    assert not BUDGET.over_threshold(BUDGET.estimate(messages))

    await _compactor(llm).chat(messages, budget=BUDGET, tools=tools)

    (sent,) = llm.sent
    assert llm.summaries == [] and messages[3]["content"] == RESULT
    assert sent[3]["content"] == "[mesh] Peak temperature 612 K"


async def test_the_tools_of_the_call_count_against_the_tail_after_an_overflow():
    # 13,084 tokens: under the threshold, so the list goes out whole and the provider refuses it.
    messages = [*_task(), *_call("a"), _go()]
    llm = LoopLLM(_overflow(), _response("recovered"), summary="")
    tools = _bulky(9_000)
    assert not BUDGET.over_threshold(BUDGET.estimate(messages, tools=tools))

    response = await _compactor(llm).chat(messages, budget=BUDGET, tools=tools)

    # With 9,041 tokens of tools and task and 1,500 for a summary, the tail has 1,729 tokens:
    # the call is before it. The summary is tried, fails, and the retry is a stubbed copy.
    assert response.text == "recovered" and len(llm.summaries) == 1
    first, retry = llm.sent
    assert first is messages and messages[3]["content"] == RESULT
    assert retry[3]["content"] == "[mesh] Peak temperature 612 K"


async def test_another_error_of_the_call_is_raised_as_it_is():
    messages = [*_task(), *_call("a"), *_call("b"), *_call("c"), *_call("d"), _go()]
    llm = LoopLLM(RuntimeError("gateway down"))

    with pytest.raises(RuntimeError, match="gateway down"):
        await _compactor(llm).chat(messages, budget=UNKNOWN)

    assert len(llm.sent) == 1 and llm.summaries == []


async def test_compact_in_place_can_force_a_summary_and_reports_a_failure(caplog):
    messages = [*_task(), *_call("a"), *_call("b"), *_call("c"), *_call("d"), _go()]
    llm = LoopLLM()
    compactor = _compactor(llm)

    assert await compactor.compact_in_place(messages, budget=BUDGET, force_summary=True)

    # Stubs alone would have fitted this budget.
    assert len(llm.summaries) == 1 and is_summary_message(messages[2])
    assert compactor.record.covered == (2, 3, 4, 5, 6, 7) and compactor.record.stubs == {}

    with caplog.at_level(logging.WARNING, logger="prometheus_api.llm_client"):
        assert not await compactor.compact_in_place(messages, budget=BUDGET)
    assert "Context compaction failed: Nothing to compact" in caplog.text
    assert compactor.record.generation == 1
