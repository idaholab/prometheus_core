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

Nothing here is exported from :mod:`prometheus_api.llm_client`; import this module by
name. It must not import :mod:`prometheus_api.llm_client.client` at runtime.
"""

from __future__ import annotations

import gzip
import json
import re
import time
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, fields
from pathlib import Path
from typing import TYPE_CHECKING, Any

from .budget import IMAGE_BLOCK_TYPES, Message
from .models import ChatResponse
from .security import redact_secrets
from .tools import ToolDefinition, _decode_arguments, tool_schemas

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
