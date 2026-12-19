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

"""Token budgets for LLM tool-calling loops.

Pure helpers that measure a list of OpenAI-style messages against a model's context
window and pick the newest messages to keep verbatim. Nothing here calls a model or
changes a message. Every decision uses the one estimator, ``estimate_tokens``, so the
trigger and the tail selection cannot disagree about what fits.

This module must not import :mod:`prometheus_api.llm_client.client` at runtime.
"""

from __future__ import annotations

import importlib
import json
import math
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Any

from .models import ChatResponse
from .tools import ToolDefinition, tool_schemas

if TYPE_CHECKING:  # pragma: no cover - typing only, avoids a runtime import cycle
    from .client import AsyncLLMClient, LLMClient

Message = Mapping[str, Any]
Tools = Sequence[ToolDefinition | Mapping[str, Any]]
# ``pinned(index, message)``: true for a message that must never be summarised.
PinnedPredicate = Callable[[int, Message], bool]

# What one image costs, whatever its size. Pixels never go to the tokenizer.
IMAGE_TOKENS = 1_600
THRESHOLD_FRACTION = 0.70
# The most a window's share comes to as a trigger: a very large window is compacted
# long before it is full. A budget's ``threshold_tokens`` takes its place.
DEFAULT_THRESHOLD_TOKENS = 400_000
HARD_LIMIT_FRACTION = 0.90
TAIL_FRACTION = 0.05
MIN_TAIL_TOKENS = 8_000
MAX_TAIL_TOKENS = 25_000
SUMMARY_FRACTION = 0.025
MIN_SUMMARY_TOKENS = 1_500
MAX_SUMMARY_TOKENS = 3_000

IMAGE_BLOCK_TYPES = frozenset({"image_url", "image", "input_image"})
_CHARS_PER_TOKEN = 4
_MESSAGE_OVERHEAD_TOKENS = 4


@dataclass(frozen=True)
class UsageAnchor:
    """The provider's own prompt-token count for the first ``message_count`` messages.

    It is only valid while those messages are unchanged: drop it after a compaction.
    """

    prompt_tokens: int
    message_count: int

    @classmethod
    def from_response(cls, response: ChatResponse, message_count: int) -> UsageAnchor | None:
        """The anchor for a call that sent *message_count* messages, if usage was reported."""
        tokens = (response.usage or {}).get("prompt_tokens")
        if isinstance(tokens, bool) or not isinstance(tokens, int) or tokens <= 0:
            return None
        return cls(prompt_tokens=tokens, message_count=message_count)


def _without_images(messages: Sequence[Message]) -> tuple[list[Message], int]:
    """*messages* with image blocks removed, and how many were removed."""
    images = 0
    stripped: list[Message] = []
    for message in messages:
        content = message.get("content")
        if not isinstance(content, list):
            stripped.append(message)
            continue
        kept = [
            block
            for block in content
            if not (isinstance(block, Mapping) and block.get("type") in IMAGE_BLOCK_TYPES)
        ]
        images += len(content) - len(kept)
        stripped.append({**message, "content": kept or ""})
    return stripped, images


def _approximate(messages: Sequence[Message], schemas: list[dict[str, Any]] | None) -> int:
    """One token per four characters, plus a fixed overhead per message."""
    chars = len(json.dumps(schemas, default=str)) if schemas else 0
    for message in messages:
        chars += len(str(message.get("role") or ""))
        content = message.get("content")
        if isinstance(content, str):
            chars += len(content)
        elif content is not None:
            chars += len(json.dumps(content, default=str))
        if message.get("tool_calls"):
            chars += len(json.dumps(message["tool_calls"], default=str))
    return math.ceil(chars / _CHARS_PER_TOKEN) + _MESSAGE_OVERHEAD_TOKENS * len(messages)


def _tokenizer_count(
    model: str, messages: Sequence[Message], schemas: list[dict[str, Any]] | None
) -> int | None:
    """LiteLLM's local token count, or ``None`` when it cannot count this input."""
    try:
        litellm: Any = importlib.import_module("litellm")
        count = litellm.token_counter(model=model, messages=list(messages), tools=schemas)
    except Exception:  # an estimate must never fail a loop
        return None
    if isinstance(count, bool) or not isinstance(count, int) or count < 0:
        return None
    return count


def _count(messages: Sequence[Message], model: str | None, tools: Tools | None) -> int:
    text_only, images = _without_images(messages)
    schemas = tool_schemas(tools) if tools else None
    tokens = _tokenizer_count(model, text_only, schemas) if model and text_only else None
    if tokens is None:
        tokens = _approximate(text_only, schemas)
    return tokens + images * IMAGE_TOKENS


def estimate_tokens(
    messages: Sequence[Message],
    *,
    model: str | None = None,
    tools: Tools | None = None,
    anchor: UsageAnchor | None = None,
    calibration: float = 1.0,
) -> int:
    """Estimate the prompt tokens of *messages* plus *tools*.

    *model* is the provider model name for LiteLLM's local tokenizer; without it, or
    when the tokenizer fails, the count is one token per four characters. With an
    *anchor* only the messages after it are estimated and added to the provider's own
    count, which already includes the tools.

    *calibration* is how many tokens the provider counts for one that is counted here
    (``ContextBudget.calibrated``). Every local count is multiplied by it; an anchor's
    count is the provider's already.
    """
    if anchor is not None and 0 < anchor.message_count <= len(messages):
        newer = _count(messages[anchor.message_count :], model, None)
        return anchor.prompt_tokens + round(newer * calibration)
    return round(_count(messages, model, tools) * calibration)


@dataclass(frozen=True)
class ContextBudget:
    """How much of a model's context window a loop may fill before it compacts.

    ``window`` is ``None`` when the context window is unknown. Without
    ``threshold_tokens`` such a budget never triggers a compaction, and the loop relies
    on recovering from the provider's context-overflow error.

    A loop compacts at ``threshold_fraction`` of what is usable of its window, and at
    ``DEFAULT_THRESHOLD_TOKENS`` where that share is more.

    ``threshold_tokens`` is a trigger in tokens that the loop or its deployment sets. It
    takes the place of ``DEFAULT_THRESHOLD_TOKENS``, and it never raises the threshold
    above the window's share.

    ``calibration`` scales every local count of ``estimate`` to the provider's count,
    so the thresholds, the tail and the summary are all measured in the tokens the
    provider counts. A local tokenizer and the provider disagree by a steady factor
    (1.5 and more). ``calibrated`` learns it from a call.
    """

    window: int | None
    reserve_output: int = 4096
    model: str | None = None
    threshold_fraction: float = THRESHOLD_FRACTION
    hard_limit_fraction: float = HARD_LIMIT_FRACTION
    threshold_tokens: int | None = None
    calibration: float = 1.0

    def __post_init__(self) -> None:
        if not (math.isfinite(self.calibration) and self.calibration > 0):
            raise ValueError("ContextBudget calibration must be a positive number")
        if self.window is not None and self.window <= 0:
            raise ValueError("ContextBudget window must be positive or None")
        if self.reserve_output < 0:
            raise ValueError("ContextBudget reserve_output must not be negative")
        if self.threshold_tokens is not None and self.threshold_tokens <= 0:
            raise ValueError("ContextBudget threshold_tokens must be positive or None")
        if not 0 < self.threshold_fraction <= self.hard_limit_fraction <= 1:
            raise ValueError(
                "ContextBudget needs 0 < threshold_fraction <= hard_limit_fraction <= 1"
            )

    @classmethod
    def for_alias(
        cls,
        llm: LLMClient,
        alias: str,
        *,
        reserve_output: int = 4096,
        threshold_tokens: int | None = None,
        calibration: float = 1.0,
    ) -> ContextBudget:
        """The budget of a model alias, from the client's ``context_window``."""
        return cls(
            window=llm.context_window(alias),
            reserve_output=reserve_output,
            model=llm.resolve_model(alias),
            threshold_tokens=threshold_tokens,
            calibration=calibration,
        )

    @classmethod
    async def afor_alias(
        cls,
        llm: AsyncLLMClient,
        alias: str,
        *,
        reserve_output: int = 4096,
        threshold_tokens: int | None = None,
        calibration: float = 1.0,
    ) -> ContextBudget:
        """``for_alias`` for an ``AsyncLLMClient``."""
        return cls(
            window=await llm.context_window(alias),
            reserve_output=reserve_output,
            model=await llm.resolve_model(alias),
            threshold_tokens=threshold_tokens,
            calibration=calibration,
        )

    @property
    def usable(self) -> int | None:
        """The window minus the tokens reserved for the model's answer."""
        return None if self.window is None else max(self.window - self.reserve_output, 0)

    @property
    def threshold(self) -> int | None:
        """Compact before a call whose prompt is estimated above this.

        The window's share (``threshold_fraction`` of what is usable), or the trigger
        in tokens where that is lower: ``threshold_tokens``, and without it
        ``DEFAULT_THRESHOLD_TOKENS``. With an unknown window it is ``threshold_tokens``.
        """
        of_window = None if self.usable is None else int(self.usable * self.threshold_fraction)
        if of_window is None:
            return self.threshold_tokens
        return min(of_window, self.threshold_tokens or DEFAULT_THRESHOLD_TOKENS)

    @property
    def hard_limit(self) -> int | None:
        """Above this a call needs stubbing even when compaction was not possible."""
        return None if self.usable is None else int(self.usable * self.hard_limit_fraction)

    @property
    def tail_tokens(self) -> int:
        """How many of the newest tokens stay verbatim through a compaction."""
        if self.threshold is None:
            return MIN_TAIL_TOKENS
        tail = MIN_TAIL_TOKENS
        if self.window is not None:
            tail = max(MIN_TAIL_TOKENS, min(MAX_TAIL_TOKENS, int(self.window * TAIL_FRACTION)))
        # A low threshold cannot afford that: the tail must leave room to compact.
        return min(tail, self.threshold // 2)

    @property
    def summary_tokens(self) -> int:
        """How long a compaction's summary may get, which its writer is told."""
        if self.threshold is None:
            return MIN_SUMMARY_TOKENS
        summary = MIN_SUMMARY_TOKENS
        if self.window is not None:
            fraction = int(self.window * SUMMARY_FRACTION)
            summary = max(MIN_SUMMARY_TOKENS, min(MAX_SUMMARY_TOKENS, fraction))
        # A low threshold cannot afford that: a summary must leave room for the tail.
        return min(summary, self.threshold // 8)

    def tail_for(self, kept_tokens: int) -> int:
        """The verbatim tail of a list in which *kept_tokens* stay through a compaction.

        *kept_tokens* is what a compaction leaves where it is: the system prompt, the
        tool schemas, the pinned messages and the summary. The tail takes at most half
        of what they leave under the threshold, so a compacted list can grow by as much
        as its tail holds before it is compacted again.
        """
        if self.threshold is None:
            return self.tail_tokens
        return min(self.tail_tokens, max(self.threshold - kept_tokens, 0) // 2)

    @property
    def retry_tokens(self) -> int:
        """How much a list must grow before a compaction that did not help is tried again.

        New messages fill the tail first, so less growth than this leaves little more
        to take out than the last attempt found.
        """
        return self.tail_tokens // 2

    def estimate(
        self,
        messages: Sequence[Message],
        *,
        tools: Tools | None = None,
        anchor: UsageAnchor | None = None,
    ) -> int:
        """``estimate_tokens`` with this budget's model and calibration."""
        return estimate_tokens(
            messages, model=self.model, tools=tools, anchor=anchor, calibration=self.calibration
        )

    def calibrated(
        self, response: ChatResponse, messages: Sequence[Message], *, tools: Tools | None = None
    ) -> ContextBudget:
        """This budget, calibrated on a call that sent *messages* and *tools*.

        The calibration is what the provider counted for that request
        (``usage.prompt_tokens`` of *response*) over the local count of the same
        request. The budget itself is returned when the response reports no usage.
        """
        usage = UsageAnchor.from_response(response, len(messages))
        local = estimate_tokens(messages, model=self.model, tools=tools) if usage else 0
        if usage is None or local <= 0:
            return self
        return replace(self, calibration=usage.prompt_tokens / local)

    def over_threshold(self, tokens: int) -> bool:
        return self.threshold is not None and tokens > self.threshold

    def over_hard_limit(self, tokens: int) -> bool:
        return self.hard_limit is not None and tokens > self.hard_limit

    def floor_fits(self, floor_tokens: int) -> bool:
        """Whether compaction can help at all.

        *floor_tokens* is what no compaction removes: the system prompt, the tool
        schemas and the pinned messages. When that alone reaches the threshold, a
        loop must not compact on every call.
        """
        return self.threshold is None or floor_tokens < self.threshold


def message_groups(messages: Sequence[Message]) -> list[range]:
    """Split a provider-valid message list into groups that must stay together.

    A group is one message plus the ``tool`` messages directly after it: a system or
    user message, a plain assistant message, or an assistant message with all of its
    tool results. The ranges cover every index once, in order.
    """
    groups: list[range] = []
    start = 0
    for index in range(1, len(messages) + 1):
        if index == len(messages) or messages[index].get("role") != "tool":
            groups.append(range(start, index))
            start = index
    return groups


def select_tail(
    messages: Sequence[Message],
    groups: Sequence[range],
    budget: ContextBudget,
    *,
    pinned: PinnedPredicate | None = None,
    keep_last_exchange: bool = False,
    tail_tokens: int | None = None,
) -> int:
    """The index in *groups* where the verbatim tail starts.

    The tail is the newest run of groups that fits *tail_tokens* (``budget.tail_tokens``
    when it is not given), and at least the newest unpinned group. A group with a
    pinned message costs nothing, because it is kept wherever it is. With
    *keep_last_exchange* (a conversation with a user) the tail also reaches back to the
    newest unpinned user message and to the last plain assistant answer, whatever they
    cost.
    """

    def is_pinned(group: range) -> bool:
        return pinned is not None and any(pinned(index, messages[index]) for index in group)

    limit = budget.tail_tokens if tail_tokens is None else tail_tokens
    start = len(groups)
    used = 0
    for position in range(len(groups) - 1, -1, -1):
        group = groups[position]
        if is_pinned(group):
            continue
        cost = budget.estimate(messages[group.start : group.stop])
        if start < len(groups) and used + cost > limit:
            break
        start = position
        used += cost

    def is_plain_answer(group: range) -> bool:
        first = messages[group.start]
        return first.get("role") == "assistant" and not first.get("tool_calls") and len(group) == 1

    def is_user(group: range) -> bool:
        return messages[group.start].get("role") == "user"

    if keep_last_exchange:
        for wanted in (is_user, is_plain_answer):
            # The newest such group overall: one already inside the tail needs no reach.
            for position in range(len(groups) - 1, -1, -1):
                if wanted(groups[position]) and not is_pinned(groups[position]):
                    start = min(start, position)
                    break
    return start
