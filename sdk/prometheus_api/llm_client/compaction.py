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

"""Context compaction for LLM tool-calling loops.

``Compactor.compact`` shrinks a list of OpenAI-style messages to a token budget and
returns a ``CompactionRecord`` that says what to change; ``project`` applies a record.
Neither changes the caller's list or its messages, and nothing here stores anything:
a loop keeps the record wherever it keeps its transcript.

This module must not import :mod:`prometheus_api.llm_client.client` at runtime.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any

from .budget import (
    IMAGE_BLOCK_TYPES,
    ContextBudget,
    Message,
    PinnedPredicate,
    Tools,
    message_groups,
    select_tail,
)
from .exceptions import LLMClientError

SUMMARY_HEADER = (
    "[CONTEXT SUMMARY — reference only. Earlier turns were condensed. "
    "Your tools remain fully active.]"
)
SUMMARY_FOOTER = "[END OF SUMMARY]"
MAX_ANCHORS = 100
_STUB_CHARS = 200
_URI_RE = re.compile(r"deeplynx://[^\s\"'<>)\]\\]+")
_ARTIFACT_ID_RE = re.compile(r"\\?\"artifact_id\\?\"\s*:\s*\\?\"([^\"\\]+)")

# ``eligible(index, message)``: true for a message the caller allows to be summarised.
EligiblePredicate = Callable[[int, Message], bool]
# ``describe_result(tool_name, tool_message)``: what a stub says about one tool result.
DescribeResult = Callable[[str, Message], str]


class CompactionFailed(LLMClientError):
    """Raised when a message list cannot be compacted; the caller keeps its list."""


@dataclass(frozen=True)
class CompactionRecord:
    """One compaction of a message list.

    ``generation`` numbers the compactions of one transcript and ``based_on`` is the
    generation this one was built on, so a store can refuse a record built on a stale
    one. ``covered``, ``stubs`` and ``insert_at`` are indices into the list that was
    compacted, for ``project``; a store translates them to its own message ids.
    """

    generation: int
    based_on: int
    summary: str | None
    anchors: dict[str, list[str]] = field(default_factory=dict)
    tokens_before: int = 0
    tokens_after: int = 0
    model: str | None = None
    ineffective: int = 0
    covered: tuple[int, ...] = ()
    stubs: dict[int, str] = field(default_factory=dict)
    insert_at: int = 0


def summary_message(summary: str) -> dict[str, Any]:
    """The user message that carries a summary. Its content is always a string."""
    return {"role": "user", "content": f"{SUMMARY_HEADER}\n\n{summary}\n\n{SUMMARY_FOOTER}"}


def is_summary_message(message: Message) -> bool:
    content = message.get("content")
    return (
        message.get("role") == "user"
        and isinstance(content, str)
        and content.startswith(SUMMARY_HEADER)
    )


def _first_line(text: str) -> str:
    line = next((part.strip() for part in text.splitlines() if part.strip()), "")
    return line if len(line) <= _STUB_CHARS else line[: _STUB_CHARS - 1] + "…"


def _text(content: Any) -> str:
    return content if isinstance(content, str) else json.dumps(content, default=str)


def _tool_names(messages: Sequence[Message]) -> dict[str, str]:
    """Tool-call id -> tool name, from every assistant message."""
    names: dict[str, str] = {}
    for message in messages:
        for call in message.get("tool_calls") or []:
            function = call.get("function") or {}
            names[str(call.get("id") or "")] = str(function.get("name") or "tool")
    return names


def _image_stub(content: list[Any]) -> str | None:
    """The text of a block list with its images replaced by one placeholder line."""
    images = [
        block
        for block in content
        if isinstance(block, Mapping) and block.get("type") in IMAGE_BLOCK_TYPES
    ]
    if not images:
        return None
    texts = [
        str(block.get("text") or "")
        for block in content
        if isinstance(block, Mapping) and block.get("type") == "text"
    ]
    plural = "image" if len(images) == 1 else "images"
    return "\n".join([*filter(None, texts), f"[{len(images)} {plural} omitted]"])


def stub_tool_results(
    messages: Sequence[Message],
    groups: Iterable[range],
    *,
    describe_result: DescribeResult | None = None,
) -> dict[int, str]:
    """One-line replacements for the tool results and image blocks of *groups*.

    Returns ``{index: new content}``. A tool result becomes ``[tool] description``; a
    result identical to an earlier one of the same tool becomes ``[tool] same result
    as above``. Every call keeps its result message, and tool-call arguments are never
    touched. A message that is already a stub, or would not get shorter, is left out.
    """
    names = _tool_names(messages)
    seen: set[tuple[str, str]] = set()
    stubs: dict[int, str] = {}
    for group in groups:
        for index in group:
            message = messages[index]
            content = message.get("content")
            if message.get("role") != "tool":
                stub = _image_stub(content) if isinstance(content, list) else None
                if stub is not None:
                    stubs[index] = stub
                continue
            tool = names.get(str(message.get("tool_call_id") or ""), "tool")
            text = _text(content)
            prefix = f"[{tool}] "
            if text.startswith(prefix) and "\n" not in text:
                continue
            if (tool, text) in seen:
                stub = f"{prefix}same result as above"
            else:
                seen.add((tool, text))
                described = describe_result(tool, message) if describe_result else _first_line(text)
                stub = f"{prefix}{described}"
            if len(stub) < len(text):
                stubs[index] = stub
    return stubs


def merge_anchors(
    messages: Sequence[Message],
    groups: Iterable[range],
    previous: Mapping[str, Sequence[str]] | None = None,
) -> dict[str, list[str]]:
    """The artifact ids, ``deeplynx://`` URIs and tool names of *groups*, after *previous*.

    These are what a later call may still need by exact name. Each kind keeps its
    newest ``MAX_ANCHORS`` entries, oldest first.
    """
    found: dict[str, list[str]] = {
        kind: list((previous or {}).get(kind) or []) for kind in ("artifact_ids", "uris", "tools")
    }
    for group in groups:
        for index in group:
            message = messages[index]
            text = _text(message.get("content"))
            calls = message.get("tool_calls") or []
            found["tools"] += [
                str((call.get("function") or {}).get("name") or "") for call in calls
            ]
            found["artifact_ids"] += _ARTIFACT_ID_RE.findall(text)
            found["uris"] += _URI_RE.findall(text + json.dumps(calls, default=str))
    return {
        kind: list(dict.fromkeys(filter(None, reversed(values))))[:MAX_ANCHORS][::-1]
        for kind, values in found.items()
    }


def project(messages: Sequence[Message], record: CompactionRecord) -> list[Message]:
    """Apply *record* to the list it was made for.

    Covered messages and any earlier summary message are dropped, stubbed messages
    get their stub as content, and the summary goes in as its own user message at
    ``record.insert_at``. Every other message is the same object as in *messages*.
    """
    covered = set(record.covered)
    summary = summary_message(record.summary) if record.summary else None
    projected: list[Message] = []
    for index, message in enumerate(messages):
        if summary is not None and index == record.insert_at:
            projected.append(summary)
            summary = None
        if index in covered or is_summary_message(message):
            continue
        stub = record.stubs.get(index)
        projected.append(message if stub is None else {**message, "content": stub})
    if summary is not None:
        projected.append(summary)
    return projected


class Compactor:
    """Shrinks a message list to a ``ContextBudget``.

    *pinned* marks messages that are never summarised (system messages never are),
    *describe_result* words the stub of a tool result, and *keep_last_exchange* keeps
    the newest user message and the last plain answer verbatim (a conversation).
    """

    def __init__(
        self,
        *,
        pinned: PinnedPredicate | None = None,
        describe_result: DescribeResult | None = None,
        keep_last_exchange: bool = False,
    ) -> None:
        self.pinned = pinned
        self.describe_result = describe_result
        self.keep_last_exchange = keep_last_exchange

    def _is_fixed(self, index: int, message: Message) -> bool:
        """Never summarised and never counted against the tail."""
        return (
            message.get("role") == "system"
            or is_summary_message(message)
            or (self.pinned is not None and self.pinned(index, message))
        )

    def head_groups(
        self,
        messages: Sequence[Message],
        budget: ContextBudget,
        eligible: EligiblePredicate | None = None,
    ) -> list[range]:
        """The groups a compaction may stub and summarise: eligible, and before the tail."""
        groups = message_groups(messages)
        tail = select_tail(
            messages,
            groups,
            budget,
            pinned=self._is_fixed,
            keep_last_exchange=self.keep_last_exchange,
        )
        return [
            group
            for group in groups[:tail]
            if not any(self._is_fixed(index, messages[index]) for index in group)
            and (eligible is None or all(eligible(index, messages[index]) for index in group))
        ]

    async def compact(
        self,
        messages: Sequence[Message],
        *,
        budget: ContextBudget,
        previous: CompactionRecord | None = None,
        eligible: EligiblePredicate | None = None,
        tools: Tools | None = None,
    ) -> CompactionRecord:
        """Compact *messages* and return the record; *messages* is left alone.

        Phase 1 replaces the tool results and images of the head with one-line stubs.
        When that brings the list under ``budget.threshold`` it is the whole
        compaction, and the record carries *previous*'s summary unchanged.
        """
        head = self.head_groups(messages, budget, eligible)
        if not head:
            raise CompactionFailed("Nothing to compact: no message before the tail is eligible")
        earlier = next((m for m in messages if is_summary_message(m)), None)
        summary = previous.summary if previous is not None else None
        if summary is None and earlier is not None:
            content = str(earlier["content"])
            summary = content.removeprefix(SUMMARY_HEADER).removesuffix(SUMMARY_FOOTER).strip()
        insert_at = next(
            (
                index
                for index, message in enumerate(messages)
                if message is earlier or not self._is_fixed(index, message)
            ),
            len(messages),
        )
        generation = previous.generation if previous is not None else 0
        record = CompactionRecord(
            generation=generation + 1,
            based_on=generation,
            summary=summary,
            anchors=merge_anchors(messages, head, previous.anchors if previous else None),
            tokens_before=budget.estimate(messages, tools=tools),
            model=budget.model,
            ineffective=previous.ineffective if previous is not None else 0,
            stubs=stub_tool_results(messages, head, describe_result=self.describe_result),
            insert_at=insert_at,
        )
        tokens_after = budget.estimate(project(messages, record), tools=tools)
        if not record.stubs or budget.threshold is None or tokens_after > budget.threshold:
            raise CompactionFailed(
                f"Stubbing tool results leaves {tokens_after} tokens; a summary is needed"
            )
        return replace(record, tokens_after=tokens_after)
