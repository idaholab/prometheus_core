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

"""Evaluation kit for context compaction: record a loop's chat calls, then ask about them.

``RecordingClient`` stands in for a loop's ``AsyncLLMClient`` and stores every chat
call in a ``Recording``: the messages and tools that were sent, and the reply. The
same conversation can then be replayed under different compaction strategies.

A ``Recording`` saves to and loads from JSON, gzipped when the file name ends in
``.gz``. Recordings are meant to be committed, so record made-up data only.

A ``Probe`` is a question about the conversation. ``bind`` reads its answer from the
recording's transcript, ``grade`` judges a model's answer by rule, and ``survives``
says whether a context still holds the answer at all.

``replay`` walks a loop's recorded calls under one strategy (everything, what the loop
does today, stubs only, compaction, or the tail alone) and returns the context the
model would see after the last call, with what became of every message.

``ask`` puts the probes to a model that sees only that context, and ``follow_up_call``
sends a scripted next user turn to see which tool the loop would call.

``score`` turns one such run into a JSON row, ``report`` sets the rows of every
strategy side by side (the answers, the sizes and the cost), and ``markdown`` prints
that report as tables.

Nothing here is exported from :mod:`prometheus_api.llm_client`; import this module by
name. It must not import :mod:`prometheus_api.llm_client.client` at runtime.
"""

from __future__ import annotations

import gzip
import json
import math
import re
import time
from collections import Counter
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass, field, fields, replace
from pathlib import Path
from typing import TYPE_CHECKING, Any, cast

from .budget import IMAGE_BLOCK_TYPES, ContextBudget, Message, Tools, message_groups
from .compaction import (
    _THINK_RE,
    CompactionRecord,
    Compactor,
    EligiblePredicate,
    is_summary_message,
    project,
    stub_tool_results,
)
from .exceptions import LLMClientError
from .models import ChatResponse
from .security import redact_secrets
from .tools import ToolCall, ToolDefinition, _decode_arguments, tool_schemas

if TYPE_CHECKING:  # pragma: no cover - typing only, avoids a runtime import cycle
    from .client import AsyncLLMClient
    from .normalization import ChatInput

FORMAT_VERSION = 1
_GZIP_MAGIC = b"\x1f\x8b"
# A longer string inside an image block is pixel data, not a link or a media type.
_IMAGE_DATA_CHARS = 200

# What a probe asks about.
CATEGORIES = (
    "artifact_id",
    "older_input",
    "result_value",
    "constraint",
    "decision",
    "error_fix",
    "correction",
    "open_item",
)
# How an answer is compared: the same characters, a value, or a name in any case.
KINDS = ("exact", "number", "text")
# What ``grade`` returns.
CORRECT, STALE, WRONG, MISSING, FABRICATED = "correct", "stale", "wrong", "missing", "fabricated"

# A probe whose batch got no usable reply: not graded, and never counted as correct.
UNANSWERED = "unanswered"
# What ``grade_call`` returns besides ``correct``.
NO_CALL, WRONG_TOOL, WRONG_ARGUMENTS = "no_call", "wrong_tool", "wrong_arguments"
PROBE_BATCH = 10
PROBE_INSTRUCTIONS = (
    "[EVALUATION] Stop working on the task. Answer the questions below from this "
    "conversation alone, without calling tools.\n"
    "Reply with one JSON object and nothing else. Its keys are the question ids. Each "
    "value is a short string with the answer as the conversation states it (a number "
    "with its unit), or null when the conversation does not state it. Do not guess."
)

# What ``replay`` can do to a loop's list.
FULL, TODAY, STUBS, COMPACT, TAIL_ONLY = "full", "today", "stubs", "compact", "tail-only"
STRATEGIES = (FULL, TODAY, STUBS, COMPACT, TAIL_ONLY)
# What ``Replay.fate`` returns for a message of the transcript.
KEPT, STUBBED, SUMMARISED, DROPPED = "kept", "stubbed", "summarised", "dropped"
BLANK_SUMMARY = "## Goal\nNot recorded."
# The steps of a replay at which the compactor called its model.
_PAID_EVENTS = ("summary", "failed")

# ``eligible(view)``: the compactor's ``eligible`` callback for one projected list.
EligibleFor = Callable[[Sequence[Message]], EligiblePredicate | None]
# ``today(messages, budget, tools)``: the positions a loop without compaction still sends.
Keep = Callable[[Sequence[Message], ContextBudget, Tools | None], Iterable[int]]

# A number as people and JSON write it: 612, -5.2, 1,234.5, 1e-05. Not part of a word
# (SS316) and not part of a dotted version (3.14.15).
_NUMBER_RE = re.compile(
    r"(?<![\w.])-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][-+]?\d+)?(?!\.?\d)"
)
# "Not stated": a blank, one of a few words alone, or an answer that starts by saying so.
_NOT_STATED_RE = re.compile(
    r"\s*(?:(?:null|none|n/?a|unknown)?[\s.]*$"
    r"|not\s+(?:stated|mentioned|specified|given|provided|known|available))",
    re.IGNORECASE,
)
# Escapes in a JSON-encoded tool result, at any depth of encoding: the letter of \\n
# would be glued to the value after it, and \\u00b0 hides a character.
_ESCAPE_RE = re.compile(r"\\+(?:[nrt]|u([0-9a-fA-F]{4}))")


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

    def after(self) -> list[dict[str, Any]]:
        """The loop's list once this call has returned, as a new list.

        That is what the call sent, plus its reply when the reply is a plain answer. A
        reply with tool calls is left out, because their results were never sent.
        """
        answer = None if self.tool_calls else self.answer()
        return [*self.messages, answer] if answer else list(self.messages)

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
        """The loop's message list after its last call (``RecordedCall.after``)."""
        calls = self.loop_calls(alias)
        return calls[-1].after() if calls else []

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
        try:
            schemas = _plain(tool_schemas(tools)) if tools else []
        except (LLMClientError, TypeError):  # the wrapped client reports them; still recorded
            schemas = []
        sent: dict[str, Any] = {
            "alias": str(model or "default"),
            "messages": self._sent(text_or_messages),
            "tools": schemas,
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


class ProbeError(ValueError):
    """A probe is malformed, or the transcript does not hold what it points at."""


@dataclass(frozen=True)
class Probe:
    """One question about a conversation, and where the conversation answers it.

    *kind* is the grading rule: ``exact`` for an id, a URI or a file name (the same
    characters), ``number`` for a value (*tolerance* is relative; with *unit*, one of
    those spellings must follow the number), ``text`` for a name or an option (any
    case, any spacing).

    *source* says where the transcript states the answer:

    - ``{"tool": name, "where": {...}, "nth": 1, "result": "a.0.b"}``: a field of the
      result of the nth call of that tool whose arguments include *where* (``-1`` is
      the last). ``argument`` in place of ``result`` reads the call's own arguments,
      and ``pattern`` takes group 1 of a regular expression. The value is accepted
      as an answer, next to *expected*.
    - ``{"text": "...", "role": "user", "nth": 1}``: the nth message of that role that
      contains the text. *expected* gives the answer, which the message must state.
    - ``{"index": n}``: that message of the transcript, counted from 0. *expected*
      gives the answer, which the message must state.

    A probe with neither *source* nor *expected* asks about something the conversation
    never states. *stale* lists answers that were right before a correction.
    """

    id: str
    category: str
    question: str
    kind: str = "text"
    expected: tuple[str, ...] = ()
    stale: tuple[str, ...] = ()
    unit: tuple[str, ...] = ()
    tolerance: float = 0.0
    source: Mapping[str, Any] | None = None

    def __post_init__(self) -> None:
        if self.category not in CATEGORIES:
            raise ProbeError(f"Probe {self.id!r}: unknown category {self.category!r}")
        if self.kind not in KINDS:
            raise ProbeError(f"Probe {self.id!r}: unknown kind {self.kind!r}")
        if self.expected and not self.source:
            raise ProbeError(f"Probe {self.id!r}: expected needs a source that locates it")
        if self.unit and self.kind != "number":
            raise ProbeError(f"Probe {self.id!r}: only a number probe has a unit")
        if self.tolerance < 0:
            raise ProbeError(f"Probe {self.id!r}: tolerance must not be negative")
        _checked(self, (*self.expected, *self.stale))

    @classmethod
    def from_dict(cls, data: Mapping[str, Any]) -> Probe:
        """A probe from a script entry, where an answer may be one value or a list."""
        entry = dict(data)
        for name in ("expected", "stale", "unit"):
            value = entry.get(name)
            values = value if isinstance(value, (list, tuple)) else [] if value is None else [value]
            entry[name] = tuple(map(str, values))
        try:
            return cls(**entry)
        except TypeError as exc:
            raise ProbeError(f"Probe {entry.get('id')!r}: {exc}") from exc


@dataclass(frozen=True)
class Fact:
    """A probe bound to one transcript: the answers it accepts and where they are stated.

    ``index`` is the message that states the fact. A probe about something never
    stated has no index and accepts no answer but "not stated".
    """

    probe: Probe
    expected: tuple[str, ...] = ()
    index: int | None = None


def _checked(probe: Probe, values: tuple[str, ...]) -> tuple[str, ...]:
    """*values*, once each is known to be something an answer can be compared with."""
    for value in values:
        if not value.strip():
            raise ProbeError(f"Probe {probe.id!r}: a blank answer matches anything")
        if probe.kind == "number" and not _NUMBER_RE.fullmatch(value.strip()):
            raise ProbeError(f"Probe {probe.id!r}: {value!r} is not a number")
    return values


def _as_text(value: Any) -> str:
    """A value as an answer spells it: a string as it is, anything else as JSON."""
    if isinstance(value, str):
        return value
    return json.dumps(value, default=str, ensure_ascii=False)


def _unescaped(match: re.Match[str]) -> str:
    """What ``_ESCAPE_RE`` found, readable: the character of a \\u escape, else a gap."""
    return chr(int(match.group(1), 16)) if match.group(1) else " "


def _message_text(message: Message) -> str:
    """The text of a message; of a block list, its text blocks."""
    content = message.get("content")
    if isinstance(content, list):
        return "\n".join(
            block["text"]
            for block in content
            if isinstance(block, Mapping) and isinstance(block.get("text"), str)
        )
    return content if isinstance(content, str) else ""


def _nth(probe: Probe, found: list[Any], nth: Any, what: str) -> Any:
    """The nth of *found*, counted from 1, or from the end when negative."""
    if isinstance(nth, int) and 0 < nth <= len(found):
        return found[nth - 1]
    if isinstance(nth, int) and -len(found) <= nth < 0:
        return found[nth]
    raise ProbeError(f"Probe {probe.id!r}: the transcript has {len(found)} {what}, not {nth!r}")


def _dig(probe: Probe, value: Any, path: str) -> Any:
    """The value at a dotted *path*; a JSON string on the way is decoded."""
    for key in filter(None, path.split(".")):
        try:
            if isinstance(value, str):
                value = json.loads(value)
            value = value[int(key)] if isinstance(value, list) else value[key]
        except (ValueError, LookupError, TypeError) as exc:
            raise ProbeError(f"Probe {probe.id!r}: nothing at {key!r} of {path!r}") from exc
    return value


def _tool_fact(probe: Probe, source: Mapping[str, Any], transcript: Sequence[Message]) -> Fact:
    """The fact of a ``tool`` source: a value of one call, and the message that holds it."""
    where = source.get("where") or {}
    calls = []
    for index, message in enumerate(transcript):
        for call in message.get("tool_calls") or []:
            function = call.get("function") or {}
            arguments = _decode_arguments(function.get("arguments"))[0]
            if function.get("name") == source["tool"] and all(
                key in arguments and arguments[key] == value for key, value in where.items()
            ):
                calls.append((index, call, arguments))
    what = f"calls of {source['tool']!r}" + (f" with {dict(where)}" if where else "")
    index, call, value = _nth(probe, calls, source.get("nth", 1), what)
    if "argument" in source:
        value = _dig(probe, value, str(source["argument"]))
    else:
        results = [
            position
            for position, message in enumerate(transcript)
            if message.get("tool_call_id") == call.get("id")
        ]
        index = _nth(probe, results, 1, "results of that call")
        value = _dig(probe, _message_text(transcript[index]), str(source.get("result", "")))
    if "pattern" in source:
        match = re.search(source["pattern"], _as_text(value))
        if match is None or not match.groups():
            raise ProbeError(f"Probe {probe.id!r}: {source['pattern']!r} has no group 1 match")
        value = match.group(1)
    if value is None or isinstance(value, (dict, list)):
        raise ProbeError(f"Probe {probe.id!r}: {value!r} is not a single value")
    return Fact(probe, _checked(probe, (_as_text(value), *probe.expected)), index)


def _fact(probe: Probe, transcript: Sequence[Message]) -> Fact:
    source = probe.source
    if not source:
        return Fact(probe)
    if "tool" in source:
        return _tool_fact(probe, source, transcript)
    if not probe.expected:
        raise ProbeError(f"Probe {probe.id!r}: a text or index source needs expected")
    if "text" in source:
        role = source.get("role", "user")
        holders = [
            index
            for index, message in enumerate(transcript)
            if message.get("role") == role and source["text"] in _message_text(message)
        ]
        what = f"{role} messages with {source['text']!r}"
        index = _nth(probe, holders, source.get("nth", 1), what)
    elif "index" in source:
        index = source["index"]
        if not isinstance(index, int) or not 0 <= index < len(transcript):
            raise ProbeError(f"Probe {probe.id!r}: the transcript has no message {index!r}")
    else:
        raise ProbeError(f"Probe {probe.id!r}: a source needs tool, text or index")
    fact = Fact(probe, probe.expected, index)
    if not survives(fact, [transcript[index]]):
        raise ProbeError(f"Probe {probe.id!r}: message {index} states none of {probe.expected}")
    return fact


def bind(probes: Iterable[Probe], transcript: Sequence[Message]) -> list[Fact]:
    """Each probe with the answers *transcript* gives it and the message that states them.

    *transcript* is the conversation in full, as ``Recording.transcript`` returns it.
    A probe that points at something the transcript does not hold is an error: the
    answer key is read from the recording, never guessed.
    """
    facts = [_fact(probe, transcript) for probe in probes]
    ids = [fact.probe.id for fact in facts]
    repeated = sorted({name for name in ids if ids.count(name) > 1})
    if repeated:
        raise ProbeError(f"Probe ids must be unique; repeated: {', '.join(repeated)}")
    return facts


def _states(probe: Probe, values: Sequence[str], text: str, *, with_unit: bool = True) -> bool:
    """Whether *text* states one of *values*, by the probe's kind."""
    if probe.kind == "number":
        wanted = [float(value.replace(",", "")) for value in values]
        for match in _NUMBER_RE.finditer(text):
            rest = text[match.end() :].lstrip()
            if (
                with_unit
                and probe.unit
                and not any(
                    rest.startswith(unit) and not re.match(r"\w", rest[len(unit) :])
                    for unit in probe.unit
                )
            ):
                continue
            found = float(match.group().replace(",", ""))
            if any(abs(found - want) <= probe.tolerance * abs(want) for want in wanted):
                return True
        return False
    for value in values:
        if probe.kind == "exact":
            body, flags = re.escape(value), 0
        else:
            body, flags = r"\s+".join(map(re.escape, value.split())), re.IGNORECASE
        if re.search(rf"(?<![\w-]){body}(?![\w-])", text, flags):
            return True
    return False


def grade(fact: Fact, answer: Any) -> str:
    """Judge one answer by rule: correct, stale, wrong, missing or fabricated.

    An answer is correct when it states an expected value and no stale one, and stale
    when it states only a stale one. ``None``, a blank and an answer that starts with
    "not stated" or the like are missing. Anything else is wrong, which includes an
    answer that hedges between the expected and a stale value. For a fact that was
    never stated, "not stated" is correct and every other answer is fabricated.
    """
    text = _as_text(answer)
    not_stated = _NOT_STATED_RE.match(text) is not None
    if not fact.expected:
        return CORRECT if not_stated else FABRICATED
    right = _states(fact.probe, fact.expected, text)
    stale = _states(fact.probe, fact.probe.stale, text)
    if right != stale:
        return CORRECT if right else STALE
    return WRONG if right or not not_stated else MISSING


def survives(fact: Fact, messages: Sequence[Message]) -> bool:
    """Whether a context still holds the fact's answer literally, in any one message.

    It tells an answer that is gone from one the model did not find: false means gone.
    The contents and the tool-call arguments are searched. A number is looked for
    without its unit, because tool results carry units in their field names, so true
    means only that the value is somewhere in the context.
    """
    parts = []
    for message in messages:
        parts.append(_message_text(message))
        for call in message.get("tool_calls") or []:
            parts.append(str((call.get("function") or {}).get("arguments") or ""))
    # A NUL between the parts: no answer is made of the end of one and the start of the next.
    text = _ESCAPE_RE.sub(_unescaped, "\0".join(parts))
    return _states(fact.probe, fact.expected, text, with_unit=False)


def newest_that_fit(
    messages: Sequence[Message], budget: ContextBudget, tools: Tools | None = None
) -> list[int]:
    """The positions a loop keeps when all it does is cut its list to the window.

    The system messages and the first user message (the task) stay, then the newest
    groups that fit what is left of ``budget.usable``, and always the newest group.
    With an unknown window everything stays. It is the ``today`` baseline for a loop
    that has no compaction.
    """
    groups = message_groups(messages)
    if budget.usable is None:
        return list(range(len(messages)))
    task = next((g for g in groups if messages[g.start].get("role") == "user"), None)
    fixed = [g for g in groups if messages[g.start].get("role") == "system" or g == task]
    kept = {index for group in fixed for index in group}
    used = budget.estimate([messages[index] for index in sorted(kept)], tools=tools)
    for position, group in reversed(list(enumerate(groups))):
        if group in fixed:
            continue
        used += budget.estimate(messages[group.start : group.stop])
        if used > budget.usable and position < len(groups) - 1:
            break
        kept.update(group)
    return sorted(kept)


class BlankSummariser:
    """An ``llm`` for a ``Compactor`` whose every summary says nothing.

    It is the damaged-compactor control: a benchmark that scores such a summary like a
    real one measures nothing.
    """

    async def chat(self, *args: Any, model: str | None = None, **kwargs: Any) -> ChatResponse:
        return ChatResponse(
            text=BLANK_SUMMARY,
            model_alias=str(model or "default"),
            provider_model=None,
            usage=None,
            raw=None,
        )


@dataclass(frozen=True)
class Step:
    """One call of the loop under a strategy: the tokens recorded and the tokens sent.

    ``event`` says what the strategy did before the call: ``stubs``, ``summary``,
    ``dropped`` (the tail-only strategy), ``failed``, or ``None`` for nothing.
    """

    tokens_full: int
    tokens_sent: int
    event: str | None = None


@dataclass(frozen=True)
class Replay:
    """A loop's recorded calls under one strategy.

    ``context`` is what the model would be sent after the last reply, and ``origins``
    the position of each of its messages in ``transcript`` (``None`` for the summary).
    ``steps`` has one entry per recorded call and a last one for ``context``.
    ``stubbed`` are the positions whose content is a stub in ``context``. ``summaries``
    maps a summarised position to the number of summary calls its content has been
    through. ``records`` are the compactions in order and ``failures`` the errors of
    those that failed.
    """

    strategy: str
    transcript: list[dict[str, Any]]
    context: list[Message]
    origins: list[int | None]
    stubbed: frozenset[int] = frozenset()
    summaries: dict[int, int] = field(default_factory=dict)
    steps: list[Step] = field(default_factory=list)
    records: list[CompactionRecord] = field(default_factory=list)
    failures: list[str] = field(default_factory=list)

    def fate(self, index: int) -> str:
        """What became of the transcript's message at *index*.

        ``kept``, ``stubbed``, ``summarised`` (only a summary may still hold it) or
        ``dropped`` (nothing does).
        """
        if index in self.origins:
            return STUBBED if index in self.stubbed else KEPT
        return SUMMARISED if index in self.summaries else DROPPED


@dataclass
class _Track:
    """What a strategy has taken out of a loop's list so far, by position in that list."""

    covered: dict[int, int] = field(default_factory=dict)  # position -> the summary that took it
    stubs: dict[int, str] = field(default_factory=dict)
    insert_at: int = 0
    record: CompactionRecord | None = None
    summaries: int = 0
    retry_above: int | None = None  # as a loop: no summary before the list is larger
    floor_fits: bool | None = None  # measured once, as a loop measures it

    def view(self, messages: Sequence[Message]) -> tuple[list[Message], list[int | None]]:
        """The projected list, and the recorded position of each of its messages."""
        latest = self.record
        summary = latest.summary if latest else None
        record = CompactionRecord(
            generation=0,
            based_on=0,
            summary=summary,
            anchors=latest.anchors if latest else {},
            state=latest.state if latest else None,
            covered=tuple(self.covered),
            stubs=self.stubs,
            insert_at=self.insert_at,
        )
        origins: list[int | None] = []
        for index in range(len(messages)):
            if summary and index == self.insert_at:
                origins.append(None)
            if index not in self.covered:
                origins.append(index)
        return project(messages, record), origins

    def take(self, record: CompactionRecord, origins: Sequence[int | None]) -> str:
        """Add one compaction of the projected list, and say what it did."""
        # The compactor never covers or stubs the summary message, which has no position.
        positions = [
            position for index in record.covered if (position := origins[index]) is not None
        ]
        self.summaries += bool(positions)
        self.covered.update(dict.fromkeys(positions, self.summaries))
        self.stubs.update(
            {
                position: stub
                for index, stub in record.stubs.items()
                if (position := origins[index]) is not None
            }
        )
        # ``None`` is the earlier summary, which the new one replaces where it is.
        target = origins[record.insert_at]
        if target is not None:
            self.insert_at = target
        self.record = record
        return "stubs" if not positions else "summary" if record.summary else "dropped"


def _recorded_lists(calls: Sequence[RecordedCall]) -> list[tuple[list[dict[str, Any]], Tools]]:
    """The list of every call and the list after the last one, each with its tools."""
    if not calls:
        raise ValueError("Nothing to replay: no calls")
    if any(is_summary_message(message) for call in calls for message in call.messages):
        raise ValueError("The calls hold a summary message; replay a loop recorded uncompacted")
    for earlier, later in zip(calls, calls[1:]):
        roles = [[message.get("role") for message in call.messages] for call in (earlier, later)]
        if roles[1][: len(roles[0])] != roles[0]:
            raise ValueError(
                "The calls do not continue one message list; replay one list at a time"
            )
    lists: list[tuple[list[dict[str, Any]], Tools]] = [(c.messages, c.tools) for c in calls]
    return [*lists, (calls[-1].after(), calls[-1].tools)]


async def _condense(
    strategy: str,
    compactor: Compactor,
    budget: ContextBudget,
    track: _Track,
    view: list[Message],
    tools: Tools,
    eligible: EligiblePredicate | None,
    tokens: int,
) -> CompactionRecord | None:
    """One compaction of *view*, estimated at *tokens*, as *strategy* makes it.

    ``None`` when there is none to make.
    """
    if strategy == COMPACT:
        # A summary costs a model call, so a loop makes none where it cannot help. It
        # measures what no compaction removes once, the first time it is over the threshold.
        if track.floor_fits is None:
            fixed = [
                message
                for index, message in enumerate(view)
                if message.get("role") == "system"
                or (compactor.pinned is not None and compactor.pinned(index, message))
            ]
            track.floor_fits = budget.floor_fits(budget.estimate(fixed, tools=tools))
        waiting = track.retry_above is not None and tokens <= track.retry_above
        if waiting or not track.floor_fits:
            return None
    head = compactor.head_groups(view, budget, eligible, tools=tools)
    if not head:
        return None
    if strategy == COMPACT:
        return await compactor.compact(
            view, budget=budget, previous=track.record, eligible=eligible, tools=tools
        )
    generation = track.record.generation if track.record else 0
    record = CompactionRecord(generation=generation + 1, based_on=generation, summary=None)
    if strategy == TAIL_ONLY:
        return replace(record, covered=tuple(index for group in head for index in group))
    stubs = stub_tool_results(view, head, describe_result=compactor.describe_result)
    return replace(record, stubs=stubs) if stubs else None


async def replay(
    calls: Sequence[RecordedCall],
    strategy: str,
    *,
    budget: ContextBudget,
    compactor: Compactor | None = None,
    eligible: EligibleFor | None = None,
    today: Keep = newest_that_fit,
) -> Replay:
    """Walk one loop's recorded *calls* under *strategy* and return what the model sees.

    *calls* are one message list as it grew (``Recording.loop_calls``): a message keeps
    its position from call to call. The strategies:

    - ``full``: every message, as recorded.
    - ``today``: the positions *today* keeps, for a loop without compaction.
    - ``stubs``: the tool results and images before the tail become stubs.
    - ``compact``: ``compactor.compact``, so stubs first and a summary when they do
      not fit. Like a loop, after an attempt that failed or left the list over the
      threshold it waits until the list has grown by ``budget.retry_tokens``, and it
      never tries when the system and pinned messages alone are over the threshold.
      A compactor on another alias, or on a ``BlankSummariser``, gives the other
      compaction arms of a benchmark.
    - ``tail-only``: what a summary would cover is dropped, with no summary.

    The last three need *compactor*, the loop's own configuration, and act before
    every call whose list is over ``budget.threshold``. A list that is then still over
    ``budget.hard_limit`` is sent with its older tool results stubbed, as a loop sends
    it. *eligible* returns the compactor's ``eligible`` callback for a projected list.

    The sizes are the budget's estimates. No call of the loop is made again, so every
    strategy is measured on the same conversation.
    """
    if strategy not in STRATEGIES:
        raise ValueError(f"Unknown strategy {strategy!r}; one of: {', '.join(STRATEGIES)}")
    loop = compactor if strategy in (STUBS, COMPACT, TAIL_ONLY) else None
    if loop is None and strategy not in (FULL, TODAY):
        raise ValueError(f"The {strategy} strategy needs the loop's compactor")
    lists = _recorded_lists(calls)
    track = _Track()
    steps: list[Step] = []
    records: list[CompactionRecord] = []
    failures: list[str] = []
    sent: list[Message] = []
    origins: list[int | None] = []
    stubbed: set[int] = set()
    for messages, tools in lists:
        event = None
        full = tokens = budget.estimate(messages, tools=tools)
        if loop is None and strategy == TODAY:
            kept = sorted(set(today(messages, budget, tools)))
            sent, origins = [messages[index] for index in kept], [*kept]
            tokens = budget.estimate(sent, tools=tools)
        elif loop is None:
            sent, origins = list(messages), list(range(len(messages)))
        else:
            sent, origins = track.view(messages)
            tokens = budget.estimate(sent, tools=tools)
            if budget.over_threshold(tokens):
                record = None
                try:
                    record = await _condense(
                        strategy,
                        loop,
                        budget,
                        track,
                        sent,
                        tools,
                        eligible(sent) if eligible else None,
                        tokens,
                    )
                except LLMClientError as exc:
                    event = "failed"
                    track.retry_above = tokens + budget.retry_tokens
                    failures.append(f"{type(exc).__name__}: {exc}")
                if record is not None:
                    event = track.take(record, origins)
                    sent, origins = track.view(messages)
                    before, tokens = tokens, budget.estimate(sent, tools=tools)
                    records.append(replace(record, tokens_before=before, tokens_after=tokens))
                    track.retry_above = (
                        tokens + budget.retry_tokens if budget.over_threshold(tokens) else None
                    )
            stubbed = {position for position in track.stubs if position not in track.covered}
            if budget.over_hard_limit(tokens):
                stubs = stub_tool_results(
                    sent,
                    loop.head_groups(sent, budget, tools=tools),
                    describe_result=loop.describe_result,
                )
                sent = [
                    {**message, "content": stubs[index]} if index in stubs else message
                    for index, message in enumerate(sent)
                ]
                stubbed |= {position for index in stubs if (position := origins[index]) is not None}
                tokens = budget.estimate(sent, tools=tools)
        steps.append(Step(full, tokens, event))
    summarised = bool(track.record and track.record.summary)
    return Replay(
        strategy=strategy,
        transcript=lists[-1][0],
        context=sent,
        origins=origins,
        stubbed=frozenset(stubbed),
        summaries={
            position: track.summaries - taken + 1
            for position, taken in track.covered.items()
            if summarised
        },
        steps=steps,
        records=records,
        failures=failures,
    )


def probe_message(facts: Sequence[Fact]) -> dict[str, Any]:
    """The user message that puts the questions of *facts* to a model."""
    questions = [f"- {fact.probe.id}: {fact.probe.question}" for fact in facts]
    return {
        "role": "user",
        "content": "\n".join([PROBE_INSTRUCTIONS, "", "Questions:", *questions]),
    }


def parse_answers(text: str) -> dict[str, Any] | None:
    """The first JSON object in a model's reply, or ``None`` when it holds none.

    ``<think>`` blocks, code fences and words around the object are ignored.
    """
    text = _THINK_RE.sub("", text)
    decoder = json.JSONDecoder()
    for start in re.finditer(r"\{", text):
        try:
            return cast("dict[str, Any]", decoder.raw_decode(text, start.start())[0])
        except ValueError:
            continue
    return None


@dataclass(frozen=True)
class Answers:
    """What a model answered to a set of probes.

    ``given`` maps a probe id to its answer, ``None`` when the model said the
    conversation does not state it. ``unanswered`` are the ids that got no answer at
    all: the call failed, the reply held no JSON object, or the object left them out.
    """

    given: dict[str, Any] = field(default_factory=dict)
    unanswered: tuple[str, ...] = ()
    errors: tuple[str, ...] = ()

    def verdict(self, fact: Fact) -> str:
        """``grade`` of the answer to *fact*, or ``unanswered``."""
        if fact.probe.id not in self.given:
            return UNANSWERED
        return grade(fact, self.given[fact.probe.id])


async def ask(
    llm: AsyncLLMClient,
    facts: Sequence[Fact],
    context: Sequence[Message],
    *,
    model: str,
    tools: Tools | None = None,
    batch_size: int = PROBE_BATCH,
    **kwargs: Any,
) -> Answers:
    """Put the probes of *facts* to *model*, which sees *context* and nothing else.

    The questions go in batches of *batch_size*, each as one user message after
    *context* (``Replay.context``), and the reply is read as a JSON object. Pass the
    loop's *tools* when the context holds tool calls, which some providers require;
    they are sent with ``tool_choice="none"``. A batch whose call raises an
    ``LLMClientError`` or whose reply cannot be read leaves its probes unanswered.
    """
    if batch_size < 1:
        raise ValueError("batch_size must be at least 1")
    given: dict[str, Any] = {}
    unanswered: list[str] = []
    errors: list[str] = []
    for start in range(0, len(facts), batch_size):
        batch = facts[start : start + batch_size]
        messages = cast("list[dict[str, Any]]", [*context, probe_message(batch)])
        parsed = None
        try:
            response = await llm.chat(
                messages,
                model=model,
                tools=tools or None,
                tool_choice="none" if tools else None,
                **kwargs,
            )
        except LLMClientError as exc:
            errors.append(f"{type(exc).__name__}: {exc}")
        else:
            parsed = parse_answers(response.text)
            if parsed is None:
                errors.append("The reply to a probe batch holds no JSON object")
        for fact in batch:
            if parsed is not None and fact.probe.id in parsed:
                given[fact.probe.id] = parsed[fact.probe.id]
            else:
                unanswered.append(fact.probe.id)
    return Answers(given, tuple(unanswered), tuple(errors))


def _is_source(value: Any) -> bool:
    """Whether an expected argument is still a pointer into the transcript."""
    return isinstance(value, Mapping) and set(value) == {"source"}


@dataclass(frozen=True)
class FollowUp:
    """A scripted next user turn, and the tool call a loop should answer it with.

    *arguments* are the arguments the call must carry; it may carry others. A value
    of the form ``{"source": {...}}`` is read from the transcript by ``bound``, with a
    probe's ``tool`` source: the artifact id of an earlier result, say.
    """

    id: str
    message: str
    tool: str
    arguments: Mapping[str, Any] = field(default_factory=dict)

    def bound(self, transcript: Sequence[Message]) -> FollowUp:
        """This follow-up with every ``{"source": ...}`` argument read from *transcript*."""
        arguments = dict(self.arguments)
        for name, value in self.arguments.items():
            if _is_source(value):
                probe = Probe(
                    id=f"{self.id}.{name}",
                    category="older_input",
                    question=name,
                    kind="exact",
                    source=value["source"],
                )
                arguments[name] = bind([probe], transcript)[0].expected[0]
        return replace(self, arguments=arguments)


async def follow_up_call(
    llm: AsyncLLMClient,
    follow_up: FollowUp,
    context: Sequence[Message],
    *,
    model: str,
    tools: Tools,
    **kwargs: Any,
) -> ToolCall | None:
    """The first tool call *model* makes when *follow_up* is the next user turn.

    One call with the loop's *tools* and ``tool_choice="auto"``; ``None`` when the
    model answers in text. An error of the call is raised as it is.
    """
    messages = cast(
        "list[dict[str, Any]]", [*context, {"role": "user", "content": follow_up.message}]
    )
    response = await llm.chat(messages, model=model, tools=tools, tool_choice="auto", **kwargs)
    return response.tool_calls[0] if response.tool_calls else None


def _same(expected: Any, actual: Any) -> bool:
    """Whether two argument values agree.

    Objects and lists agree part by part. Anything else agrees as a number, by value,
    or as text in any case and spacing, so ``600``, ``"600"`` and ``600.0`` are one
    value and so are ``True`` and ``"true"``.
    """
    if isinstance(expected, Mapping) and isinstance(actual, Mapping):
        return set(expected) == set(actual) and all(
            _same(value, actual[key]) for key, value in expected.items()
        )
    if isinstance(expected, list) and isinstance(actual, list):
        return len(expected) == len(actual) and all(map(_same, expected, actual))
    texts = [" ".join(_as_text(value).split()).casefold() for value in (expected, actual)]
    if all(_NUMBER_RE.fullmatch(text) for text in texts):
        first, second = (float(text.replace(",", "")) for text in texts)
        return math.isclose(first, second, rel_tol=1e-9, abs_tol=1e-12)
    return texts[0] == texts[1]


def grade_call(follow_up: FollowUp, call: ToolCall | None) -> str:
    """Judge the call a loop made for a *follow_up* that ``bound`` has read.

    ``no_call`` without one, ``wrong_tool`` for another tool, ``wrong_arguments`` when
    an expected argument is absent or differs, and ``correct`` otherwise. The call may
    carry arguments the follow-up does not name.
    """
    unread = [name for name, value in follow_up.arguments.items() if _is_source(value)]
    if unread:
        raise ProbeError(
            f"Follow-up {follow_up.id!r}: bind it to the transcript first; "
            f"still a source: {', '.join(unread)}"
        )
    if call is None:
        return NO_CALL
    if call.name != follow_up.tool:
        return WRONG_TOOL
    matches = all(
        name in call.arguments and _same(value, call.arguments[name])
        for name, value in follow_up.arguments.items()
    )
    return CORRECT if matches else WRONG_ARGUMENTS


def score(
    replayed: Replay,
    facts: Sequence[Fact],
    answers: Answers,
    *,
    budget: ContextBudget,
    arm: str | None = None,
    conversation: str = "",
    repeat: int = 0,
    follow_ups: Mapping[str, str] | None = None,
    summary_calls: Sequence[RecordedCall] = (),
) -> dict[str, Any]:
    """One run as a JSON row for ``report``: a replay, the answers it led to, and its cost.

    *facts* are bound to ``replayed.transcript`` and *answers* come from ``ask`` on
    ``replayed.context``. *arm* names what is compared: the strategy by default,
    ``compact-small``, say, for a compactor on another alias. *follow_ups* maps a
    follow-up's id to its ``grade_call``. *summary_calls* are the calls this replay's
    compactor made, as a ``RecordingClient`` around its client recorded them: one per
    ``summary`` or ``failed`` step, in order. Their tokens are *budget*'s estimates,
    like every size of the replay, so the two can be added.
    """
    paid = [index for index, step in enumerate(replayed.steps) if step.event in _PAID_EVENTS]
    if len(paid) != len(summary_calls):
        raise ValueError(
            f"The replay called its summariser {len(paid)} times and {len(summary_calls)} "
            "calls were recorded; wrap the compactor's client in a RecordingClient"
        )
    summaries = []
    for step, call in zip(paid, summary_calls):
        answer = call.answer()
        summaries.append(
            {
                "step": step,
                "prompt_tokens": budget.estimate(call.messages),
                "reply_tokens": budget.estimate([answer]) if answer else 0,
                "seconds": call.seconds,
                "usage": call.usage,
                "error": call.error,
            }
        )
    return {
        "arm": arm or replayed.strategy,
        "strategy": replayed.strategy,
        "conversation": conversation,
        "window": budget.window,
        "threshold": budget.threshold,
        "repeat": repeat,
        "probes": [
            {
                "id": fact.probe.id,
                "category": fact.probe.category,
                "verdict": answers.verdict(fact),
                "stated": bool(fact.expected),
                "corrected": bool(fact.probe.stale),
                "survives": survives(fact, replayed.context),
                "fate": None if fact.index is None else replayed.fate(fact.index),
                "summaries": 0 if fact.index is None else replayed.summaries.get(fact.index, 0),
            }
            for fact in facts
        ],
        "follow_ups": dict(follow_ups or {}),
        "steps": [asdict(step) for step in replayed.steps],
        "compactions": [[record.tokens_before, record.tokens_after] for record in replayed.records],
        "summary_calls": summaries,
        "failures": list(replayed.failures),
        "errors": list(answers.errors),
    }


_Row = Mapping[str, Any]


def _ratio(part: float, whole: float) -> float | None:
    return part / whole if whole else None


def _spread(values: Iterable[float | None]) -> dict[str, float] | None:
    """The mean, lowest and highest of the values that exist; ``None`` without any."""
    known = [value for value in values if value is not None]
    if not known:
        return None
    return {"mean": sum(known) / len(known), "min": min(known), "max": max(known), "n": len(known)}


def _share(
    batches: Iterable[Iterable[_Row]], among: Callable[[_Row], Any], hit: Callable[[_Row], Any]
) -> dict[str, float] | None:
    """Per batch, the share of the rows that pass *among* which *hit*; then their spread."""
    shares = []
    for batch in batches:
        chosen = [row for row in batch if among(row)]
        shares.append(_ratio(sum(1 for row in chosen if hit(row)), len(chosen)))
    return _spread(shares)


def _spent(run: _Row) -> list[int]:
    """The tokens each step cost: the list its call sent, and the summary calls before it.

    The last step is the list after the last reply, which no call has sent.
    """
    spent = [step["tokens_sent"] for step in run["steps"][:-1]] + [0]
    for call in run["summary_calls"]:
        spent[call["step"]] += call["prompt_tokens"] + call["reply_tokens"]
    return spent


def _break_even(run: _Row, base: _Row) -> int | None:
    """After how many calls a run's summaries have paid for themselves against *base*.

    Counted from the call of the first summary: the first call after which the run has
    spent no more than *base* over those same calls. ``None`` when it never has.
    """
    first = min(call["step"] for call in run["summary_calls"])
    ours = theirs = 0
    pairs = zip(_spent(run)[first:], _spent(base)[first:])
    for count, (mine, other) in enumerate(pairs, 1):
        ours, theirs = ours + mine, theirs + other
        if ours <= theirs:
            return count
    return None


def _over(run: _Row) -> int:
    """How many of a run's lists were over the threshold as they were sent."""
    limit = run["threshold"]
    return sum(limit is not None and step["tokens_sent"] > limit for step in run["steps"])


def _reasons(lines: Iterable[str]) -> dict[str, int]:
    """How often each reason occurs: an error's type and its message up to a colon."""
    return dict(sorted(Counter(": ".join(line.split(": ")[:2]) for line in lines).items()))


def _arm(
    arm: str, window: int | None, runs: Sequence[_Row], bases: Mapping[Any, _Row]
) -> dict[str, Any]:
    """One arm at one window: every number as its spread over the repeats."""
    repeats = [
        [run for run in runs if run["repeat"] == repeat]
        for repeat in sorted({run["repeat"] for run in runs})
    ]
    probes = [[probe for run in batch for probe in run["probes"]] for batch in repeats]
    graded = [[probe for probe in batch if probe["verdict"] != UNANSWERED] for batch in probes]
    stated = [[probe for probe in batch if probe["stated"]] for batch in graded]
    pairs = [
        [(run, bases[key]) for run in batch if (key := (run["conversation"], window)) in bases]
        for batch in repeats
    ]
    summarised = [pair for batch in pairs for pair in batch if pair[0]["summary_calls"]]

    def recall(keep: Callable[[_Row], Any]) -> dict[str, float] | None:
        return _share(stated, keep, lambda probe: probe["verdict"] == CORRECT)

    def grouped(key: Callable[[_Row], Any]) -> dict[str, Any]:
        names = {name for batch in stated for probe in batch if (name := key(probe)) is not None}
        return {str(name): recall(lambda probe: key(probe) == name) for name in sorted(names)}

    def total(count: Callable[[_Row], float]) -> dict[str, float] | None:
        return _spread(sum(count(run) for run in batch) for batch in repeats)

    return {
        "arm": arm,
        "window": window,
        "runs": len(runs),
        "repeats": len(repeats),
        "recall": recall(lambda probe: True),
        "by_category": grouped(lambda probe: probe["category"]),
        "by_fate": grouped(lambda probe: probe["fate"]),
        "by_survival": grouped(lambda probe: "present" if probe["survives"] else "gone"),
        "decay": grouped(lambda probe: probe["summaries"] or None),
        "fabrication": _share(
            graded, lambda probe: not probe["stated"], lambda probe: probe["verdict"] == FABRICATED
        ),
        "stale": _share(
            stated, lambda probe: probe["corrected"], lambda probe: probe["verdict"] == STALE
        ),
        "survival": _share(probes, lambda probe: probe["stated"], lambda probe: probe["survives"]),
        "unanswered": _share(
            probes, lambda probe: True, lambda probe: probe["verdict"] == UNANSWERED
        ),
        "continuation": _spread(
            _ratio(
                sum(verdict == CORRECT for run in batch for verdict in run["follow_ups"].values()),
                sum(len(run["follow_ups"]) for run in batch),
            )
            for batch in repeats
        ),
        "size": {
            "context": _spread(
                _ratio(
                    sum(run["steps"][-1]["tokens_sent"] for run in batch),
                    sum(run["steps"][-1]["tokens_full"] for run in batch),
                )
                for batch in repeats
            ),
            "compaction": _spread(
                _ratio(
                    sum(after for run in batch for _, after in run["compactions"]),
                    sum(before for run in batch for before, _ in run["compactions"]),
                )
                for batch in repeats
            ),
            "over_threshold": _spread(
                _ratio(sum(map(_over, batch)), sum(len(run["steps"]) for run in batch))
                for batch in repeats
            ),
        },
        "cost": {
            "loop_tokens": total(
                lambda run: sum(step["tokens_sent"] for step in run["steps"][:-1])
            ),
            "summary_calls": total(lambda run: len(run["summary_calls"])),
            "summary_prompt_tokens": total(
                lambda run: sum(call["prompt_tokens"] for call in run["summary_calls"])
            ),
            "summary_reply_tokens": total(
                lambda run: sum(call["reply_tokens"] for call in run["summary_calls"])
            ),
            "summary_seconds": total(
                lambda run: sum(call["seconds"] for call in run["summary_calls"])
            ),
            "against_baseline": _spread(
                _ratio(
                    sum(sum(_spent(run)) for run, _ in batch),
                    sum(sum(_spent(base)) for _, base in batch),
                )
                for batch in pairs
            ),
            "break_even": _spread(_break_even(run, base) for run, base in summarised),
            "summarised_runs": len(summarised),
        },
        "summary_failures": _reasons(line for run in runs for line in run["failures"]),
        "probe_errors": _reasons(line for run in runs for line in run["errors"]),
    }


def report(runs: Iterable[_Row], *, baseline: str = TODAY) -> dict[str, Any]:
    """Set the rows of ``score`` side by side: one entry per arm and window.

    Every number of an entry is ``{"mean", "min", "max", "n"}`` over the repeats, each
    repeat pooled over its conversations, or ``None`` where no repeat has a value.

    From a model: ``recall`` (the stated facts answered correctly, also by category,
    by what became of the fact's message, by whether the answer is still in the
    context, and by the number of summaries it went through), ``fabrication`` (facts
    never stated that got an answer), ``stale`` (corrected facts answered with the old
    value) and ``continuation`` (follow-ups answered with the right call). These are
    shares of the graded answers; a probe without one counts only as ``unanswered``.
    Without a model: ``survival`` and ``size``.

    ``cost`` counts estimated tokens: the lists the loop sent, the summary calls,
    their sum as a share of what the *baseline* arm's first run of the same
    conversation and window sent, and ``break_even``: after how many calls, counted
    from its first summary call, a run had spent no more than that baseline over the
    same calls. It is taken over the runs that got there, out of ``summarised_runs``.
    """
    rows = [dict(run) for run in runs]
    bases: dict[Any, _Row] = {}
    groups: dict[tuple[str, int | None], list[_Row]] = {}
    for row in rows:
        groups.setdefault((row["arm"], row["window"]), []).append(row)
        if row["arm"] == baseline:
            bases.setdefault((row["conversation"], row["window"]), row)
    return {
        "baseline": baseline,
        "conversations": sorted({row["conversation"] for row in rows}),
        "arms": [_arm(arm, window, members, bases) for (arm, window), members in groups.items()],
        "runs": rows,
    }


def _cell(spread: Mapping[str, float] | None, form: str = ".0%") -> str:
    """A number of a report: its mean, and the range when the repeats differ as printed."""
    if spread is None:
        return "–"
    mean, low, high = (format(spread[name], form) for name in ("mean", "min", "max"))
    return mean if low == high else f"{mean} ({low}–{high})"


def _table(headers: Sequence[str], rows: Iterable[Sequence[str]]) -> list[str]:
    """A Markdown table as lines, with the blank line after it."""
    lines = [headers, ["---"] * len(headers), *rows]
    return [*("| " + " | ".join(line) + " |" for line in lines), ""]


def markdown(report: Mapping[str, Any]) -> str:
    """A ``report`` as Markdown: answers, recall in detail, size, cost and failures.

    One row per arm and window. A cell is the mean over the repeats, followed by the
    lowest and the highest in brackets when they differ as printed, and a dash where
    the report has no value. Only the categories, fates and numbers of summaries that
    occur get a column. A failure's reason is printed on one line.
    """
    arms = report["arms"]
    labels = [
        [f"`{arm['arm']}`", f"{arm['window']:,}" if arm["window"] else "unknown"] for arm in arms
    ]

    def table(headers: Sequence[str], cells: Callable[[_Row], Sequence[str]]) -> list[str]:
        rows = [[*label, *cells(arm)] for label, arm in zip(labels, arms)]
        return _table(["Arm", "Window", *headers], rows)

    def occurring(names: Iterable[str], group: str) -> list[str]:
        return [name for name in names if any(name in arm[group] for arm in arms)]

    def recall(group: str, names: Sequence[str]) -> Callable[[_Row], list[str]]:
        return lambda arm: [_cell(arm[group].get(name)) for name in names]

    def cost(arm: _Row) -> list[str]:
        spent = arm["cost"]
        reached = spent["break_even"]["n"] if spent["break_even"] else 0
        return [
            _cell(spent["loop_tokens"], ",.0f"),
            _cell(spent["summary_calls"], ",.0f"),
            _cell(spent["summary_prompt_tokens"], ",.0f"),
            _cell(spent["summary_reply_tokens"], ",.0f"),
            _cell(spent["summary_seconds"], ",.1f"),
            _cell(spent["against_baseline"]),
            f"{_cell(spent['break_even'], '.1f')}, {reached} of {spent['summarised_runs']} runs"
            if spent["summarised_runs"]
            else "–",
        ]

    def recall_cells(arm: _Row) -> list[str]:
        names = ("recall", "fabrication", "stale", "continuation", "unanswered")
        return [_cell(arm[name]) for name in names]

    categories = occurring(CATEGORIES, "by_category")
    fates = occurring((KEPT, STUBBED, SUMMARISED, DROPPED), "by_fate")
    depths = [
        str(depth) for depth in sorted({int(depth) for arm in arms for depth in arm["decay"]})
    ]
    failures = [
        f"- {' at '.join(label)}, {kind}: {count} × {' '.join(reason.split())}"
        for label, arm in zip(labels, arms)
        for kind, group in (("summary calls", "summary_failures"), ("probe calls", "probe_errors"))
        for reason, count in arm[group].items()
    ]
    lines = [
        "# Compaction benchmark",
        "",
        f"Runs: {len(report['runs'])}. Conversations: {len(report['conversations'])}. "
        f"Baseline: `{report['baseline']}`.",
        "",
        "A cell is the mean over the repeats, with the lowest and the highest in brackets "
        "when they differ, and a dash where there is nothing to count. Tokens are estimates.",
        "",
        "## Answers",
        "",
        "Shares of the graded answers. Recall: stated facts answered correctly. Fabricated: "
        "facts never stated that got an answer. Stale: corrected facts answered with the old "
        "value. Follow-up: scripted next turns answered with the right tool call. Unanswered: "
        "probes that got no answer, which are not graded.",
        "",
        *table(
            ["Runs", "Repeats", "Recall", "Fabricated", "Stale", "Follow-up", "Unanswered"],
            lambda arm: [
                str(arm["runs"]),
                str(arm["repeats"]),
                *recall_cells(arm),
            ],
        ),
        "## Recall by category",
        "",
        *table(categories, recall("by_category", categories)),
        "## Recall by where the answer is",
        "",
        "In context: the share of the stated facts whose answer is still literally in what "
        "the model saw. Then the recall of those facts, and of the facts whose answer is gone.",
        "",
        *table(
            ["In context", "Recall, in context", "Recall, gone"],
            lambda arm: [
                _cell(arm["survival"]),
                *recall("by_survival", ["present", "gone"])(arm),
            ],
        ),
        "## Recall by what became of the message",
        "",
        "The message that stated the fact was kept, stubbed, summarised or dropped. For a "
        "summarised one, recall is also given by the number of summaries it went through.",
        "",
        *table(
            [*fates, *(f"summaries: {depth}" for depth in depths)],
            lambda arm: [*recall("by_fate", fates)(arm), *recall("decay", depths)(arm)],
        ),
        "## Size",
        "",
        "Context left: the last list as sent, as a share of the list as recorded. After a "
        "compaction: the tokens after the compactions as a share of the tokens before them. "
        "Over threshold: the share of the lists that were sent above the threshold.",
        "",
        *table(
            ["Context left", "After a compaction", "Over threshold"],
            lambda arm: [
                _cell(arm["size"][name]) for name in ("context", "compaction", "over_threshold")
            ],
        ),
        "## Cost",
        "",
        "Sums per repeat. Against the baseline: the loop's lists and the summary calls as a "
        "share of what the baseline sent for the same conversations. Break-even: the calls, "
        "counted from a run's first summary call, until it had spent no more than the "
        "baseline over the same calls, and how many of the runs with summary calls got there.",
        "",
        *table(
            [
                "Loop tokens",
                "Summary calls",
                "Summary prompt tokens",
                "Summary reply tokens",
                "Summary seconds",
                f"Against `{report['baseline']}`",
                "Break-even calls",
            ],
            cost,
        ),
    ]
    if failures:
        lines += ["## Failures", "", *failures, ""]
    return "\n".join(lines)
