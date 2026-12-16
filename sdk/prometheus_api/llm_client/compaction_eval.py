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

"""Evaluation kit for context compaction: record a loop's chat calls.

``RecordingClient`` stands in for a loop's ``AsyncLLMClient`` and stores every chat
call in a ``Recording``: the messages and tools that were sent, and the reply. The
same conversation can then be replayed under different compaction strategies.

A ``Recording`` saves to and loads from JSON, gzipped when the file name ends in
``.gz``. Recordings are meant to be committed, so record made-up data only.

Nothing here is exported from :mod:`prometheus_api.llm_client`; import this module by
name. It must not import :mod:`prometheus_api.llm_client.client` at runtime.
"""

from __future__ import annotations

import gzip
import json
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, fields
from pathlib import Path
from typing import TYPE_CHECKING, Any

from .budget import IMAGE_BLOCK_TYPES
from .models import ChatResponse
from .security import redact_secrets
from .tools import ToolDefinition, tool_schemas

if TYPE_CHECKING:  # pragma: no cover - typing only, avoids a runtime import cycle
    from .client import AsyncLLMClient
    from .normalization import ChatInput

FORMAT_VERSION = 1
_GZIP_MAGIC = b"\x1f\x8b"
# A longer string inside an image block is pixel data, not a link or a media type.
_IMAGE_DATA_CHARS = 200


def _plain(value: Any) -> Any:
    """A JSON-only deep copy: exactly what a saved recording gives back."""
    return json.loads(json.dumps(value, default=str))


class _Table:
    """Distinct JSON values in the order they were first seen."""

    def __init__(self) -> None:
        self.rows: list[Any] = []
        self._positions: dict[str, int] = {}

    def add(self, value: Any) -> int:
        """The position of *value*, which is added when no equal value is there."""
        key = json.dumps(value, sort_keys=True)
        if key not in self._positions:
            self._positions[key] = len(self.rows)
            self.rows.append(value)
        return self._positions[key]


def _without_image_data(value: Any) -> Any:
    """An image block with every long string replaced by a note of its length."""
    if isinstance(value, dict):
        return {key: _without_image_data(item) for key, item in value.items()}
    if isinstance(value, str) and len(value) > _IMAGE_DATA_CHARS:
        return f"[image data omitted: {len(value)} characters]"
    return value


def _snapshot(message: dict[str, Any], keep_image_data: bool) -> dict[str, Any]:
    """A copy of *message* that later changes to the loop's list cannot reach."""
    copy: dict[str, Any] = _plain(message)
    content = copy.get("content")
    if keep_image_data or not isinstance(content, list):
        return copy
    copy["content"] = [
        _without_image_data(block)
        if isinstance(block, dict) and block.get("type") in IMAGE_BLOCK_TYPES
        else block
        for block in content
    ]
    return copy


@dataclass(frozen=True)
class RecordedCall:
    """One chat call: what was sent and what came back.

    ``messages`` and ``tools`` (function schemas) are as they were sent. ``tool_calls``
    holds ``{"id", "name", "arguments"}`` for each tool call of the reply. A call that
    raised has ``error`` and no reply.
    """

    alias: str
    messages: list[dict[str, Any]]
    tools: list[dict[str, Any]] = field(default_factory=list)
    tool_choice: Any = None
    kwargs: dict[str, Any] = field(default_factory=dict)
    text: str = ""
    tool_calls: list[dict[str, Any]] = field(default_factory=list)
    finish_reason: str | None = None
    usage: dict[str, Any] | None = None
    provider_model: str | None = None
    error: str | None = None
    seconds: float = 0.0

    def answer(self) -> dict[str, Any] | None:
        """The reply as an assistant message, or ``None`` when the call gave none."""
        if not self.tool_calls:
            return {"role": "assistant", "content": self.text} if self.text.strip() else None
        return {
            "role": "assistant",
            "content": self.text if self.text.strip() else None,
            "tool_calls": [
                {
                    "id": call["id"],
                    "type": "function",
                    "function": {
                        "name": call["name"],
                        "arguments": json.dumps(call["arguments"]),
                    },
                }
                for call in self.tool_calls
            ],
        }


@dataclass
class Recording:
    """The chat calls of one conversation, in the order they were made.

    Calls share their message objects: a message that was sent on ten calls is one
    dictionary. Read them; do not change them.
    """

    name: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)
    calls: list[RecordedCall] = field(default_factory=list)

    def loop_calls(self, alias: str | None = None) -> list[RecordedCall]:
        """The answered calls that offered tools: a tool-calling loop's own calls.

        Calls without tools (a title, a summary) and calls that raised are left out.
        *alias* keeps one loop's calls when several loops share the recording.
        """
        return [
            call
            for call in self.calls
            if call.tools and call.error is None and alias in (None, call.alias)
        ]

    def transcript(self, alias: str | None = None) -> list[dict[str, Any]]:
        """The loop's message list after its last call.

        That is what the call sent, plus its reply when the reply is a plain answer. A
        reply with tool calls is left out, because their results were never sent.
        """
        calls = self.loop_calls(alias)
        if not calls:
            return []
        answer = None if calls[-1].tool_calls else calls[-1].answer()
        return [*calls[-1].messages, answer] if answer else list(calls[-1].messages)

    def to_dict(self) -> dict[str, Any]:
        """The JSON form, with each distinct message and tool list stored once.

        A loop sends its whole list again on every call, so a call names its messages
        by their position in one table.
        """
        messages, tools = _Table(), _Table()
        calls = []
        for call in self.calls:
            row = {item.name: getattr(call, item.name) for item in fields(call)}
            row["messages"] = [messages.add(message) for message in call.messages]
            row["tools"] = tools.add(call.tools) if call.tools else None
            calls.append(row)
        return {
            "format": FORMAT_VERSION,
            "name": self.name,
            "metadata": self.metadata,
            "messages": messages.rows,
            "tools": tools.rows,
            "calls": calls,
        }

    @classmethod
    def from_dict(cls, data: Mapping[str, Any]) -> Recording:
        """The recording of a ``to_dict`` result."""
        if data.get("format") != FORMAT_VERSION:
            raise ValueError(
                f"Unsupported recording format {data.get('format')!r}; "
                f"this kit reads format {FORMAT_VERSION}"
            )
        calls = [
            RecordedCall(
                **{
                    **row,
                    "messages": [data["messages"][position] for position in row["messages"]],
                    "tools": [] if row["tools"] is None else data["tools"][row["tools"]],
                }
            )
            for row in data["calls"]
        ]
        return cls(name=data["name"], metadata=data["metadata"], calls=calls)

    def save(self, path: str | Path) -> None:
        """Write the recording as JSON, gzipped when *path* ends in ``.gz``.

        No time stamp and no file name go into the gzip header, so a committed file
        only changes when its recording does.
        """
        path = Path(path)
        data = json.dumps(self.to_dict(), ensure_ascii=False, indent=1).encode("utf-8")
        if path.suffix != ".gz":
            path.write_bytes(data)
            return
        with (
            path.open("wb") as raw,
            gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as packed,
        ):
            packed.write(data)

    @classmethod
    def load(cls, path: str | Path) -> Recording:
        """Read a recording that ``save`` wrote, gzipped or not."""
        data = Path(path).read_bytes()
        if data.startswith(_GZIP_MAGIC):
            data = gzip.decompress(data)
        return cls.from_dict(json.loads(data))


class RecordingClient:
    """Stands in for an ``AsyncLLMClient`` and records every chat call.

    Give it to the loop in place of its client and read ``recording`` afterwards. A
    call is passed on with the arguments it came with, its reply or its exception goes
    back to the loop unchanged, and everything other than chat calls reaches *llm*
    directly. The messages are copied before the call, so a loop that edits its list
    later does not edit the recording.

    Image blocks keep their type, which is all a token estimate reads, and lose their
    pixel data unless *keep_image_data* is set. *clock* times the calls.
    """

    def __init__(
        self,
        llm: AsyncLLMClient,
        *,
        name: str = "",
        metadata: Mapping[str, Any] | None = None,
        keep_image_data: bool = False,
        clock: Callable[[], float] = time.perf_counter,
    ) -> None:
        self._llm = llm
        self._keep_image_data = keep_image_data
        self._clock = clock
        # Equal messages of different calls are one object, as in a loaded recording.
        self._messages = _Table()
        self.recording = Recording(name=name, metadata=_plain(dict(metadata or {})))

    def __getattr__(self, name: str) -> Any:
        return getattr(self._llm, name)

    def _sent(self, text_or_messages: Any) -> list[dict[str, Any]]:
        """Copies of the messages of one call; entries the client will refuse are left out."""
        if isinstance(text_or_messages, str):
            text_or_messages = [{"role": "user", "content": text_or_messages}]
        if not isinstance(text_or_messages, list):
            return []
        return [
            self._messages.rows[self._messages.add(_snapshot(message, self._keep_image_data))]
            for message in text_or_messages
            if isinstance(message, dict)
        ]

    async def chat(
        self,
        text_or_messages: ChatInput,
        model: str | None = None,
        trace_tags: Mapping[str, Any] | None = None,
        *,
        tools: Sequence[ToolDefinition | Mapping[str, Any]] | None = None,
        tool_choice: str | Mapping[str, Any] | None = None,
        **kwargs: Any,
    ) -> ChatResponse:
        """``llm.chat`` with the same arguments, recorded."""
        sent: dict[str, Any] = {
            "alias": str(model or "default"),
            "messages": self._sent(text_or_messages),
            "tools": _plain(tool_schemas(tools)) if tools else [],
            "tool_choice": _plain(tool_choice),
            "kwargs": _plain(kwargs),
        }
        started = self._clock()

        def record(**reply: Any) -> None:
            seconds = round(self._clock() - started, 3)
            self.recording.calls.append(RecordedCall(**sent, **reply, seconds=seconds))

        try:
            response = await self._llm.chat(
                text_or_messages,
                model=model,
                trace_tags=trace_tags,
                tools=tools,
                tool_choice=tool_choice,
                **kwargs,
            )
        except Exception as exc:
            record(error=str(redact_secrets(f"{type(exc).__name__}: {exc}")))
            raise
        record(
            text=response.text,
            tool_calls=[
                {"id": call.id, "name": call.name, "arguments": _plain(call.arguments)}
                for call in response.tool_calls
            ],
            finish_reason=response.finish_reason,
            usage=_plain(response.usage),
            provider_model=response.provider_model,
        )
        return response

    async def __call__(self, text_or_messages: ChatInput, **kwargs: Any) -> ChatResponse:
        return await self.chat(text_or_messages, **kwargs)

    async def small(self, text_or_messages: ChatInput, **kwargs: Any) -> ChatResponse:
        return await self.chat(text_or_messages, model="small", **kwargs)

    async def medium(self, text_or_messages: ChatInput, **kwargs: Any) -> ChatResponse:
        return await self.chat(text_or_messages, model="medium", **kwargs)

    async def large(self, text_or_messages: ChatInput, **kwargs: Any) -> ChatResponse:
        return await self.chat(text_or_messages, model="large", **kwargs)

    async def vision(self, text_or_messages: ChatInput, **kwargs: Any) -> ChatResponse:
        return await self.chat(text_or_messages, model="vision", **kwargs)
