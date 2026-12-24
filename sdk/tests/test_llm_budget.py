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

"""Token estimates, context budgets, message groups and tail selection (spec 015)."""

from __future__ import annotations

import ast
import importlib
from pathlib import Path

import litellm
import pytest

from prometheus_api.llm_client import (
    AsyncLLMClient,
    ChatResponse,
    ContextBudget,
    LLMClient,
    LLMConfig,
    ToolDefinition,
    UsageAnchor,
    budget as budget_module,
    estimate_tokens,
    message_groups,
    select_tail,
)
from prometheus_api.llm_client.budget import DEFAULT_THRESHOLD_TOKENS, IMAGE_TOKENS

TOOL = ToolDefinition(name="run_thermal", description="Run the thermal analysis.")
IMAGE = {"type": "image_url", "image_url": {"url": "data:image/png;base64," + "A" * 4000}}


def _call(call_id: str, results: int = 1) -> list[dict]:
    """An assistant message with one tool call per result, and those results."""
    calls = [
        {"id": f"{call_id}-{n}", "type": "function", "function": {"name": "t", "arguments": "{}"}}
        for n in range(results)
    ]
    return [
        {"role": "assistant", "content": None, "tool_calls": calls},
        *({"role": "tool", "tool_call_id": call["id"], "content": "done"} for call in calls),
    ]


def _user(text: str = "next") -> dict:
    return {"role": "user", "content": text}


def _answer(text: str = "here you go") -> dict:
    return {"role": "assistant", "content": text}


def _fixed_cost(monkeypatch, tokens_per_message: int) -> None:
    """Make every message cost the same, so tail tests read as message counts."""
    monkeypatch.setattr(
        budget_module, "_count", lambda messages, model, tools: tokens_per_message * len(messages)
    )


def test_estimate_falls_back_to_characters_without_a_model():
    messages = [_user("x" * 400)]

    # 400 characters of content + 4 of role, 4 characters per token, 4 tokens per message.
    assert estimate_tokens(messages) == 101 + 4
    assert estimate_tokens(messages, tools=[TOOL]) > estimate_tokens(messages)


def test_estimate_without_a_model_counts_text_blocks():
    blocks = [{"role": "user", "content": [{"type": "text", "text": "x" * 400}]}]

    assert estimate_tokens(blocks) > estimate_tokens([_user("x" * 400)])


def test_estimate_counts_tool_call_arguments_and_tool_results():
    plain = [{"role": "assistant", "content": None}]
    with_call = _call("c1")

    assert estimate_tokens(with_call) > estimate_tokens(plain) + estimate_tokens(with_call[1:])


def test_estimate_uses_the_tokenizer_for_a_model(monkeypatch):
    seen: dict = {}

    def token_counter(model, messages, tools):
        seen.update(model=model, messages=messages, tools=tools)
        return 1234

    monkeypatch.setattr(litellm, "token_counter", token_counter)

    assert estimate_tokens([_user()], model="openai/m", tools=[TOOL]) == 1234
    assert seen["model"] == "openai/m"
    assert seen["tools"] == [TOOL.as_schema()]


@pytest.mark.parametrize("result", [RuntimeError("no tokenizer"), None, -1, True])
def test_estimate_survives_a_tokenizer_that_cannot_count(monkeypatch, result):
    def token_counter(**kwargs):
        if isinstance(result, Exception):
            raise result
        return result

    monkeypatch.setattr(litellm, "token_counter", token_counter)
    messages = [_user("x" * 400)]

    assert estimate_tokens(messages, model="openai/m") == estimate_tokens(messages)


def test_estimate_with_the_real_tokenizer_handles_tool_calls():
    messages = [_user("Run the thermal analysis."), *_call("c1", results=2)]

    assert estimate_tokens(messages, model="openai/unknown-gateway-model", tools=[TOOL]) > 0


def test_an_image_costs_a_fixed_amount_and_never_reaches_the_tokenizer(monkeypatch):
    sent: list = []

    def token_counter(model, messages, tools):
        sent.extend(messages)
        return 10

    monkeypatch.setattr(litellm, "token_counter", token_counter)
    render = {"role": "user", "content": [{"type": "text", "text": "Render 1"}, IMAGE, IMAGE]}
    only_images = {"role": "user", "content": [IMAGE]}

    assert estimate_tokens([render, only_images], model="openai/m") == 10 + 3 * IMAGE_TOKENS
    assert sent[0]["content"] == [{"type": "text", "text": "Render 1"}]
    assert sent[1]["content"] == ""
    assert render["content"][1] is IMAGE  # the caller's message is untouched
    assert estimate_tokens([only_images]) < IMAGE_TOKENS + 10


def test_an_anchor_replaces_the_estimate_of_what_it_covers():
    old = [_user("x" * 4000), _answer("y" * 4000)]
    new = [_user("and then?")]
    anchor = UsageAnchor(prompt_tokens=500, message_count=2)

    assert estimate_tokens(old + new, anchor=anchor) == 500 + estimate_tokens(new)
    # The provider's count already includes the tools.
    assert estimate_tokens(old + new, tools=[TOOL], anchor=anchor) == 500 + estimate_tokens(new)
    assert estimate_tokens(old, anchor=anchor) == 500


def test_an_anchor_that_covers_more_than_the_list_is_ignored():
    messages = [_user("x" * 400)]
    stale = UsageAnchor(prompt_tokens=90_000, message_count=7)

    assert estimate_tokens(messages, anchor=stale) == estimate_tokens(messages)


@pytest.mark.parametrize(
    ("usage", "expected"),
    [
        ({"prompt_tokens": 812, "completion_tokens": 20}, UsageAnchor(812, 3)),
        ({"prompt_tokens": 0}, None),
        ({"prompt_tokens": "812"}, None),
        ({"prompt_tokens": True}, None),
        ({}, None),
        (None, None),
    ],
)
def test_usage_anchor_from_response(usage, expected):
    response = ChatResponse(text="", model_alias="m", provider_model=None, usage=usage, raw={})

    assert UsageAnchor.from_response(response, 3) == expected


def test_budget_thresholds():
    """BEH-015-03."""
    budget = ContextBudget(window=200_000, reserve_output=4_096)

    assert budget.usable == 195_904
    assert budget.threshold == 137_132
    assert budget.hard_limit == 176_313
    assert budget.tail_tokens == 10_000
    assert budget.over_threshold(137_133) and not budget.over_threshold(137_132)
    assert budget.over_hard_limit(176_314) and not budget.over_hard_limit(176_313)
    assert budget.floor_fits(137_131) and not budget.floor_fits(137_132)


@pytest.mark.parametrize(
    ("window", "tail"),
    [(1_000_000, 25_000), (200_000, 10_000), (128_000, 8_000), (16_000, 4_166), (None, 8_000)],
)
def test_tail_is_clamped_and_leaves_room_in_a_small_window(window, tail):
    assert ContextBudget(window=window).tail_tokens == tail


@pytest.mark.parametrize(
    ("window", "summary"),
    [
        (1_000_000, 3_000),
        (100_000, 2_500),
        (64_000, 1_600),
        (32_000, 1_500),
        (16_000, 1_041),
        (None, 1_500),
    ],
)
def test_a_summary_is_clamped_and_leaves_room_in_a_small_window(window, summary):
    assert ContextBudget(window=window).summary_tokens == summary


@pytest.mark.parametrize(
    ("window", "kept", "tail"),
    [
        # threshold 8,332, tail 4,166: the tail is half of what stays free under the threshold.
        (16_000, 0, 4_166),
        (16_000, 1, 4_165),
        (16_000, 2_000, 3_166),
        (16_000, 8_330, 1),
        (16_000, 8_331, 0),
        (16_000, 9_000, 0),
        # threshold 137,132, tail 10,000: never more than the budget's own tail.
        (200_000, 100_000, 10_000),
        (200_000, 117_132, 10_000),
        (200_000, 117_134, 9_999),
        (200_000, 120_000, 8_566),
        # No threshold to leave room under.
        (None, 0, 8_000),
        (None, 1_000_000, 8_000),
    ],
)
def test_the_tail_leaves_room_for_what_a_compaction_keeps(window, kept, tail):
    assert ContextBudget(window=window).tail_for(kept) == tail


@pytest.mark.parametrize(
    ("window", "growth"), [(1_000_000, 12_500), (200_000, 5_000), (16_000, 2_083), (None, 4_000)]
)
def test_a_retry_waits_for_half_a_tail_of_growth(window, growth):
    assert ContextBudget(window=window).retry_tokens == growth


def test_an_unknown_window_never_triggers():
    budget = ContextBudget(window=None)

    assert budget.usable is None and budget.threshold is None and budget.hard_limit is None
    assert not budget.over_threshold(10**9) and not budget.over_hard_limit(10**9)
    assert budget.floor_fits(10**9)


@pytest.mark.parametrize(
    ("window", "tokens", "threshold"),
    [
        # The window's share is 697,132 and 137,132: the setting never goes above it.
        (1_000_000, 400_000, 400_000),
        (1_000_000, 32_000, 32_000),
        # It takes the place of the default 400,000, so it may be more than that.
        (1_000_000, 600_000, 600_000),
        (1_000_000, 800_000, 697_132),
        (200_000, 137_131, 137_131),
        (200_000, 137_132, 137_132),
        (200_000, 137_133, 137_132),
        (200_000, 400_000, 137_132),
        (None, 32_000, 32_000),
    ],
)
def test_a_threshold_in_tokens_stays_within_the_windows_share(window, tokens, threshold):
    """BEH-015-05 and BEH-015-06 are the 600,000 and 800,000 rows."""
    budget = ContextBudget(window=window, reserve_output=4_096, threshold_tokens=tokens)

    assert budget.threshold == threshold
    assert budget.over_threshold(threshold + 1) and not budget.over_threshold(threshold)
    assert budget.floor_fits(threshold - 1) and not budget.floor_fits(threshold)
    # What the provider accepts is the window's alone.
    assert budget.hard_limit == ContextBudget(window=window, reserve_output=4_096).hard_limit


@pytest.mark.parametrize(
    ("window", "threshold"),
    [
        # 70 % of the window less the 4,096 answer tokens, or 400,000, whichever is lower.
        (200_000, 137_132),
        (575_524, 399_999),
        (575_525, 400_000),
        (575_526, 400_000),
        (1_000_000, 400_000),
        (2_000_000, 400_000),
    ],
)
def test_the_default_threshold_is_the_windows_share_or_400_000_tokens(window, threshold):
    """BEH-015-07 and BEH-015-08."""
    budget = ContextBudget(window=window, reserve_output=4_096)

    assert DEFAULT_THRESHOLD_TOKENS == 400_000
    assert budget.threshold == threshold
    assert budget.over_threshold(threshold + 1) and not budget.over_threshold(threshold)
    # What the provider accepts is the window's alone.
    assert budget.hard_limit == int((window - 4_096) * 0.9)


@pytest.mark.parametrize(
    ("window", "tokens", "tail", "summary"),
    [
        # A large window's tail and summary, where the threshold affords them.
        (1_000_000, 400_000, 25_000, 3_000),
        (1_000_000, 32_000, 16_000, 3_000),
        (1_000_000, 10_000, 5_000, 1_250),
        # An unknown window has the smallest of both, and the same caps.
        (None, 32_000, 8_000, 1_500),
        (None, 10_000, 5_000, 1_250),
    ],
)
def test_a_threshold_in_tokens_caps_the_tail_and_the_summary(window, tokens, tail, summary):
    budget = ContextBudget(window=window, reserve_output=0, threshold_tokens=tokens)

    assert (budget.tail_tokens, budget.summary_tokens) == (tail, summary)
    assert budget.retry_tokens == tail // 2
    assert budget.tail_for(0) == tail
    assert budget.tail_for(tokens - 2_000) == 1_000


def test_a_low_trigger_on_a_large_window():
    """BEH-015-04."""
    budget = ContextBudget(window=1_000_000, reserve_output=4_096, threshold_tokens=32_000)

    assert (budget.threshold, budget.hard_limit) == (32_000, 896_313)
    assert (budget.tail_tokens, budget.summary_tokens) == (16_000, 3_000)


def test_a_window_smaller_than_the_reserve_cannot_fit_any_floor():
    budget = ContextBudget(window=4_096, reserve_output=4_096)

    assert budget.usable == 0 and budget.threshold == 0
    assert not budget.floor_fits(1)


@pytest.mark.parametrize(
    "kwargs",
    [
        {"window": 0},
        {"window": 1000, "reserve_output": -1},
        {"window": 1000, "threshold_fraction": 0},
        {"window": 1000, "threshold_fraction": 0.9, "hard_limit_fraction": 0.8},
        {"window": 1000, "hard_limit_fraction": 1.1},
        {"window": 1000, "threshold_tokens": 0},
        {"window": None, "threshold_tokens": -1},
    ],
)
def test_budget_rejects_invalid_settings(kwargs):
    with pytest.raises(ValueError, match="ContextBudget"):
        ContextBudget(**kwargs)


def _config(tmp_path) -> LLMConfig:
    path = tmp_path / "llm_config.yaml"
    path.write_text(
        "model_list:\n"
        "  - model_name: medium\n"
        "    litellm_params:\n"
        "      model: openai/medium-model\n"
        "    model_info:\n"
        "      max_input_tokens: 200000\n",
        encoding="utf-8",
    )
    return LLMConfig(config_file=path)


@pytest.mark.asyncio
async def test_budget_for_an_alias_reads_the_client(tmp_path):
    config = _config(tmp_path)
    expected = ContextBudget(window=200_000, reserve_output=8_192, model="openai/medium-model")

    assert ContextBudget.for_alias(LLMClient(config=config), "medium", reserve_output=8_192) == (
        expected
    )
    assert (
        await ContextBudget.afor_alias(
            AsyncLLMClient(config=config), "medium", reserve_output=8_192
        )
        == expected
    )
    assert expected.threshold_tokens is None

    # A loop's own trigger goes into the budget as it is given.
    lowered = ContextBudget(window=200_000, model="openai/medium-model", threshold_tokens=32_000)
    assert (
        ContextBudget.for_alias(LLMClient(config=config), "medium", threshold_tokens=32_000)
        == lowered
    )
    assert (
        await ContextBudget.afor_alias(
            AsyncLLMClient(config=config), "medium", threshold_tokens=32_000
        )
        == lowered
    )
    assert lowered.threshold == 32_000


def test_budget_estimate_uses_its_model(monkeypatch):
    monkeypatch.setattr(litellm, "token_counter", lambda model, messages, tools: len(model))

    assert ContextBudget(window=1000, model="abc").estimate([_user()]) == 3


# --- calibration: the provider's tokens per locally counted token ---------------------


def test_a_calibration_scales_every_local_count():
    messages = [_user("x" * 400), _user("y" * 396)]
    plain = estimate_tokens(messages, tools=[TOOL])
    assert estimate_tokens(messages) == 105 + 104

    assert estimate_tokens(messages, calibration=1.5) == round(209 * 1.5) == 314
    assert estimate_tokens(messages, tools=[TOOL], calibration=1.5) == round(plain * 1.5)
    assert estimate_tokens(messages, calibration=0.5) == round(209 * 0.5)
    # The anchor's count is the provider's already: only what follows it is scaled.
    anchor = UsageAnchor(prompt_tokens=1_000, message_count=1)
    assert estimate_tokens(messages, anchor=anchor, calibration=1.5) == 1_000 + 156
    assert estimate_tokens(messages, anchor=anchor) == 1_000 + 104


def test_a_budgets_estimate_is_calibrated_and_its_thresholds_are_not():
    plain = ContextBudget(window=200_000, reserve_output=4_096)
    scaled = ContextBudget(window=200_000, reserve_output=4_096, calibration=1.5)
    messages = [_user("x" * 400)]

    assert (plain.estimate(messages), scaled.estimate(messages)) == (105, 158)
    assert scaled.estimate(messages, tools=[TOOL]) == round(
        plain.estimate(messages, tools=[TOOL]) * 1.5
    )
    # The limits are the provider's tokens whatever the calibration is.
    assert (scaled.threshold, scaled.hard_limit, scaled.tail_tokens, scaled.summary_tokens) == (
        plain.threshold,
        plain.hard_limit,
        plain.tail_tokens,
        plain.summary_tokens,
    )


@pytest.mark.parametrize("calibration", [0, -1.5, float("inf"), float("nan")])
def test_a_calibration_that_is_not_a_positive_number_is_refused(calibration):
    with pytest.raises(ValueError, match="calibration must be a positive number"):
        ContextBudget(window=200_000, calibration=calibration)


def test_a_tail_holds_fewer_messages_under_a_calibration(monkeypatch):
    _fixed_cost(monkeypatch, 3_000)
    messages = [_user(), *[_answer() for _ in range(6)]]
    groups = message_groups(messages)

    # A tail of 10,000 tokens: three messages of 3,000, and two once each counts 4,500.
    assert select_tail(messages, groups, ContextBudget(window=200_000)) == 4
    assert select_tail(messages, groups, ContextBudget(window=200_000, calibration=1.5)) == 5


def _reply(usage: dict | None) -> ChatResponse:
    return ChatResponse(text="", model_alias="m", provider_model=None, usage=usage, raw={})


def test_a_budget_is_calibrated_on_the_usage_of_a_call():
    """BEH-015-09."""
    budget = ContextBudget(window=200_000, reserve_output=4_096, threshold_tokens=32_000)
    messages = [_user("x" * 400), _user("y" * 396)]
    local = estimate_tokens(messages, tools=[TOOL])

    learned = budget.calibrated(_reply({"prompt_tokens": 2 * local}), messages, tools=[TOOL])

    assert learned.calibration == 2.0 and learned.estimate(messages, tools=[TOOL]) == 2 * local
    assert learned == ContextBudget(
        window=200_000, reserve_output=4_096, threshold_tokens=32_000, calibration=2.0
    )
    # The local count of the request is never taken from an earlier calibration.
    again = learned.calibrated(_reply({"prompt_tokens": 3 * local}), messages, tools=[TOOL])
    assert again.calibration == 3.0
    # Without the tools of the request the same usage would be read as a larger ratio.
    assert budget.calibrated(_reply({"prompt_tokens": 2 * local}), messages).calibration > 2.0


def test_a_calibration_is_measured_against_the_budgets_own_tokenizer(monkeypatch):
    monkeypatch.setattr(litellm, "token_counter", lambda model, messages, tools: 50 * len(model))
    budget = ContextBudget(window=200_000, model="abc")

    # 150 by the model's tokenizer, where four characters per token would give 105.
    assert budget.calibrated(_reply({"prompt_tokens": 300}), [_user("x" * 400)]).calibration == 2.0


@pytest.mark.parametrize("usage", [None, {}, {"prompt_tokens": 0}, {"prompt_tokens": "418"}])
def test_a_call_without_usage_leaves_the_calibration_as_it_is(usage):
    budget = ContextBudget(window=200_000, calibration=1.25)

    assert budget.calibrated(_reply(usage), [_user()]) is budget


def test_a_request_with_nothing_to_count_leaves_the_calibration_as_it_is():
    budget = ContextBudget(window=200_000)

    assert budget.calibrated(_reply({"prompt_tokens": 12}), []) is budget


@pytest.mark.asyncio
async def test_budget_for_an_alias_takes_a_calibration(tmp_path):
    config = _config(tmp_path)
    expected = ContextBudget(window=200_000, model="openai/medium-model", calibration=1.5)

    assert ContextBudget.for_alias(LLMClient(config=config), "medium", calibration=1.5) == expected
    assert (
        await ContextBudget.afor_alias(AsyncLLMClient(config=config), "medium", calibration=1.5)
        == expected
    )


def test_groups_keep_an_assistant_message_with_its_tool_results():
    messages = [
        {"role": "system", "content": "s"},
        _user(),
        *_call("a", results=2),
        _answer(),
        _user(),
        *_call("b"),
    ]

    groups = message_groups(messages)

    assert groups == [range(0, 1), range(1, 2), range(2, 5), range(5, 6), range(6, 7), range(7, 9)]
    assert [index for group in groups for index in group] == list(range(len(messages)))


def test_groups_of_an_empty_or_orphaned_list():
    orphan = [{"role": "tool", "tool_call_id": "x", "content": "late"}, _user()]

    assert message_groups([]) == []
    assert message_groups(orphan) == [range(0, 1), range(1, 2)]


def test_tail_is_the_newest_run_that_fits(monkeypatch):
    _fixed_cost(monkeypatch, 3_000)
    messages = [_user("old"), *_call("a"), *_call("b"), *_call("c")]
    groups = message_groups(messages)

    # 8,000 tail tokens hold one two-message group (6,000), not two.
    assert select_tail(messages, groups, ContextBudget(window=None)) == 3
    # 25,000 hold all three call groups and the user message (21,000).
    assert select_tail(messages, groups, ContextBudget(window=1_000_000)) == 0


def test_a_tail_can_be_given_fewer_tokens_than_the_budgets(monkeypatch):
    _fixed_cost(monkeypatch, 3_000)
    messages = [_user("old"), *_call("a"), *_call("b"), *_call("c")]
    groups = message_groups(messages)
    roomy = ContextBudget(window=1_000_000)

    assert select_tail(messages, groups, roomy, tail_tokens=12_000) == 2
    assert select_tail(messages, groups, roomy, tail_tokens=11_999) == 3
    # No room at all is still the newest group, and not the budget's own tail.
    assert select_tail(messages, groups, roomy, tail_tokens=0) == 3
    assert select_tail(messages, groups, roomy, tail_tokens=None) == 0


def test_tail_always_holds_the_newest_group(monkeypatch):
    _fixed_cost(monkeypatch, 50_000)
    messages = [_user(), *_call("a"), *_call("b")]

    assert select_tail(messages, message_groups(messages), ContextBudget(window=None)) == 2
    assert select_tail([], [], ContextBudget(window=None)) == 0


def test_pinned_groups_cost_the_tail_nothing(monkeypatch):
    _fixed_cost(monkeypatch, 2_000)
    messages = [_user("old"), *_call("a"), _user("reference images"), *_call("b")]
    groups = message_groups(messages)

    def pinned(index, message):
        return message.get("content") == "reference images"

    # Unpinned, the image message uses up the room the older call group needed.
    assert select_tail(messages, groups, ContextBudget(window=None)) == 2
    assert select_tail(messages, groups, ContextBudget(window=None), pinned=pinned) == 1


def test_the_tail_holds_the_newest_unpinned_group_even_after_pinned_ones(monkeypatch):
    _fixed_cost(monkeypatch, 50_000)
    messages = [_user("old"), *_call("a"), *_call("b"), _user("reference images")]

    def pinned(index, message):
        return message.get("content") == "reference images"

    assert (
        select_tail(messages, message_groups(messages), ContextBudget(window=None), pinned=pinned)
        == 2
    )


def test_a_conversation_tail_reaches_back_to_the_last_exchange(monkeypatch):
    _fixed_cost(monkeypatch, 3_000)
    messages = [
        _user("first question"),
        *_call("a"),
        _answer("first answer"),
        _user("second question"),
        *_call("b"),
        *_call("c"),
        *_call("d"),
    ]
    groups = message_groups(messages)
    budget = ContextBudget(window=None)

    assert select_tail(messages, groups, budget) == 6
    # Back to the question in progress, then to the answer before it.
    assert select_tail(messages, groups, budget, keep_last_exchange=True) == 2


def test_a_conversation_tail_does_not_reach_past_an_exchange_it_already_holds(monkeypatch):
    _fixed_cost(monkeypatch, 1_000)
    messages = [_user("old question"), _answer("old answer"), *_call("a"), _user(), _answer()]
    groups = message_groups(messages)

    assert select_tail(messages, groups, ContextBudget(window=None), keep_last_exchange=True) == 0
    monkeypatch.setattr(budget_module, "_count", lambda messages, model, tools: 5_000)
    assert select_tail(messages, groups, ContextBudget(window=None), keep_last_exchange=True) == 3


def test_a_pinned_user_message_is_not_the_last_exchange(monkeypatch):
    _fixed_cost(monkeypatch, 5_000)
    messages = [_user("task"), *_call("a"), *_call("b")]
    groups = message_groups(messages)

    def pinned(index, message):
        return index == 0

    assert select_tail(messages, groups, ContextBudget(window=None), keep_last_exchange=True) == 0
    assert (
        select_tail(
            messages, groups, ContextBudget(window=None), pinned=pinned, keep_last_exchange=True
        )
        == 2
    )


def test_budget_module_does_not_import_the_client_at_runtime():
    """REQ-015-09: like tools.py, so the client could import it without a cycle."""
    tree = ast.parse(Path(budget_module.__file__).read_text(encoding="utf-8"))
    runtime_imports = [
        node.module for node in tree.body if isinstance(node, ast.ImportFrom) and node.level == 1
    ]

    assert "client" not in runtime_imports


def test_budget_helpers_never_call_a_model(monkeypatch, tmp_path):
    """REQ-015-09: every helper works when any completion or embedding call would fail."""

    def refuse(*args, **kwargs):
        raise AssertionError("budget.py called a model")

    for name in ("completion", "acompletion", "embedding", "aembedding", "responses"):
        monkeypatch.setattr(litellm, name, refuse)
    llm = LLMClient(config=_config(tmp_path))
    messages = [_user("x" * 400), *_call("a"), _answer()]

    budget = ContextBudget.for_alias(llm, "medium")
    tokens = budget.estimate(messages, tools=[TOOL])
    learned = budget.calibrated(_reply({"prompt_tokens": 2 * tokens}), messages, tools=[TOOL])

    assert tokens > 0 and learned.calibration > 1.0
    assert not budget.over_threshold(tokens) and budget.floor_fits(tokens)
    assert select_tail(messages, message_groups(messages), budget) == 0


def test_the_package_exports_the_budget_names():
    """REQ-015-10."""
    package = importlib.import_module("prometheus_api.llm_client")

    expected = {"ContextBudget", "UsageAnchor", "estimate_tokens", "message_groups", "select_tail"}

    assert expected <= set(package.__all__)
    assert all(hasattr(package, name) for name in expected)
