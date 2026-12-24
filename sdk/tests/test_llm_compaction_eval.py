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

"""The compaction evaluation kit's recorder and recording format (spec 016)."""

from __future__ import annotations

import ast
import gzip
import json
from pathlib import Path

import pytest

import prometheus_api.llm_client as llm_client
from prometheus_api.llm_client import (
    ChatResponse,
    Compactor,
    ContextBudget,
    LLMContextWindowError,
    LLMToolCallError,
    ToolCall,
    ToolDefinition,
    estimate_tokens,
)
from prometheus_api.llm_client import compaction_eval
from prometheus_api.llm_client.compaction_eval import (
    FORMAT_VERSION,
    RecordedCall,
    Recording,
    RecordingClient,
)

SYSTEM = {"role": "system", "content": "You are an engineering assistant."}
ASK = {"role": "user", "content": "Run the thermal analysis for SS316 at 550 °C."}
THERMAL = ToolDefinition(name="thermal", description="Thermal analysis")
LOOKUP = {"type": "function", "function": {"name": "lookup", "parameters": {"type": "object"}}}
PIXELS = "data:image/png;base64," + "A" * 4_000


def _reply(text: str = "", *calls: tuple[str, str, dict], usage: dict | None = None):
    return ChatResponse(
        text=text,
        model_alias="medium",
        provider_model="fake-1",
        usage=usage,
        raw=None,
        tool_calls=tuple(ToolCall(id=i, name=n, arguments=a) for i, n, a in calls),
        finish_reason="tool_calls" if calls else "stop",
    )


class FakeLLM:
    """Stands in for ``AsyncLLMClient``: scripted replies, and every call kept."""

    def __init__(self, *replies: ChatResponse | Exception) -> None:
        self.replies = list(replies)
        self.calls: list[dict] = []

    async def chat(self, text_or_messages, model=None, trace_tags=None, **kwargs):
        self.calls.append(
            {"input": text_or_messages, "model": model, "trace_tags": trace_tags, **kwargs}
        )
        reply = self.replies.pop(0) if self.replies else _reply("ok")
        if isinstance(reply, Exception):
            raise reply
        return reply

    async def context_window(self, alias: str) -> int:
        return 64_000

    async def resolve_model(self, alias: str) -> str:
        return "fake-1"


def _clock(*times: float):
    return iter(times).__next__


def _tool_turn(call_id: str, result: str) -> list[dict]:
    """The assistant message of one ``thermal`` call and its result."""
    call = {
        "id": call_id,
        "type": "function",
        "function": {"name": "thermal", "arguments": '{"material": "SS316"}'},
    }
    return [
        {"role": "assistant", "content": None, "tool_calls": [call]},
        {"role": "tool", "tool_call_id": call_id, "content": result},
    ]


async def _recorded_loop() -> Recording:
    """A title call, two loop calls on ``medium`` and one loop call on ``large``."""
    llm = FakeLLM(
        _reply("Thermal run"),
        _reply("", ("c1", "thermal", {"material": "SS316"})),
        _reply("Peak temperature 612 K."),
        _reply("", ("c9", "lookup", {})),
    )
    client = RecordingClient(llm, name="thermal")
    await client.small([ASK])
    messages = [SYSTEM, ASK]
    await client.medium(messages, tools=[THERMAL])
    messages += _tool_turn("c1", "Peak temperature 612 K")
    await client.medium(messages, tools=[THERMAL])
    await client.large([SYSTEM, ASK], tools=[LOOKUP])
    return client.recording


# --- RecordingClient -------------------------------------------------------------------


async def test_a_call_is_recorded_with_what_was_sent_and_what_came_back():
    """REQ-016-01, REQ-016-02."""
    usage = {"prompt_tokens": 120, "completion_tokens": 9}
    reply = _reply("Running it.", ("c1", "thermal", {"material": "SS316"}), usage=usage)
    client = RecordingClient(FakeLLM(reply), clock=_clock(10.0, 12.5))

    await client.chat(
        [SYSTEM, ASK], model="medium", tools=[THERMAL, LOOKUP], tool_choice="auto", max_tokens=64
    )

    assert client.recording.calls == [
        RecordedCall(
            alias="medium",
            messages=[SYSTEM, ASK],
            tools=[THERMAL.as_schema(), LOOKUP],
            tool_choice="auto",
            kwargs={"max_tokens": 64},
            text="Running it.",
            tool_calls=[{"id": "c1", "name": "thermal", "arguments": {"material": "SS316"}}],
            finish_reason="tool_calls",
            usage=usage,
            provider_model="fake-1",
            error=None,
            seconds=2.5,
        )
    ]


async def test_the_call_is_passed_on_unchanged_and_its_reply_returned():
    """REQ-016-01."""
    reply = _reply("ok")
    llm = FakeLLM(reply)
    messages, tools, tags = [SYSTEM, ASK], [THERMAL], {"step": "3"}

    returned = await RecordingClient(llm).chat(
        messages, "large", tags, tools=tools, tool_choice="auto", temperature=0
    )

    assert returned is reply
    sent = llm.calls[0]
    assert sent["input"] is messages and sent["tools"] is tools
    assert sent == {
        "input": messages,
        "model": "large",
        "trace_tags": tags,
        "tools": tools,
        "tool_choice": "auto",
        "temperature": 0,
    }


async def test_a_call_without_a_model_or_tools_records_the_default_alias():
    """REQ-016-02."""
    client = RecordingClient(FakeLLM())

    await client.chat([ASK])

    call = client.recording.calls[0]
    assert (call.alias, call.tools, call.tool_choice, call.kwargs) == ("default", [], None, {})
    assert (call.usage, call.error) == (None, None)


@pytest.mark.parametrize("alias", ["small", "medium", "large", "vision"])
async def test_the_alias_shortcuts_record_their_alias(alias):
    """REQ-016-01."""
    llm = FakeLLM()
    client = RecordingClient(llm)

    await getattr(client, alias)([ASK], tools=[THERMAL])

    assert client.recording.calls[0].alias == alias
    assert (llm.calls[0]["model"], llm.calls[0]["tools"]) == (alias, [THERMAL])


async def test_calling_the_client_is_a_chat_call():
    """REQ-016-01."""
    llm = FakeLLM()
    client = RecordingClient(llm)

    await client([ASK], model="vision")

    assert client.recording.calls[0].alias == "vision"
    assert llm.calls[0]["model"] == "vision"


async def test_everything_else_reaches_the_wrapped_client():
    """REQ-016-01."""
    client = RecordingClient(FakeLLM())

    assert await client.context_window("medium") == 64_000
    assert client.recording.calls == []


async def test_a_prompt_string_is_recorded_as_a_user_message():
    """REQ-016-02."""
    llm = FakeLLM()
    client = RecordingClient(llm)

    await client.chat("Name the alloy.")

    assert client.recording.calls[0].messages == [{"role": "user", "content": "Name the alloy."}]
    assert llm.calls[0]["input"] == "Name the alloy."


@pytest.mark.parametrize(("sent", "recorded"), [(None, []), ([ASK, "stray"], [ASK])])
async def test_input_the_client_will_refuse_is_recorded_as_far_as_it_is_messages(sent, recorded):
    """REQ-016-02: the recorder never raises in the wrapped client's place."""
    llm = FakeLLM(TypeError("LLM chat input must be a list"))
    client = RecordingClient(llm)

    with pytest.raises(TypeError):
        await client.chat(sent)

    assert client.recording.calls[0].messages == recorded
    assert llm.calls[0]["input"] is sent


@pytest.mark.parametrize(
    ("tools", "refusal"),
    [
        ([THERMAL, "stray"], LLMToolCallError("Tools must be ToolDefinition values")),
        (5, TypeError("'int' object is not iterable")),
    ],
)
async def test_tools_the_client_will_refuse_are_recorded_as_no_tools(tools, refusal):
    """REQ-016-01, REQ-016-02: the wrapped client is still called, and the call recorded."""
    llm = FakeLLM(refusal)
    client = RecordingClient(llm)

    with pytest.raises(type(refusal)) as raised:
        await client.chat([ASK], tools=tools)

    assert raised.value is refusal
    call = client.recording.calls[0]
    assert (call.messages, call.tools) == ([ASK], [])
    assert call.error == f"{type(refusal).__name__}: {refusal}"
    assert llm.calls[0]["tools"] is tools


async def test_later_changes_to_the_loops_list_do_not_reach_the_recording():
    """REQ-016-03."""
    client = RecordingClient(FakeLLM())
    turn = _tool_turn("c1", "Peak temperature 612 K")
    messages = [dict(SYSTEM), dict(ASK), *turn]

    await client.chat(messages, tools=[THERMAL])
    messages[1]["content"] = "[omitted]"
    turn[0]["tool_calls"][0]["function"]["arguments"] = "{}"
    messages.clear()

    assert client.recording.calls[0].messages == [
        SYSTEM,
        ASK,
        *_tool_turn("c1", "Peak temperature 612 K"),
    ]


async def test_a_message_sent_on_several_calls_is_one_object():
    """REQ-016-03."""
    client = RecordingClient(FakeLLM())
    messages = [dict(SYSTEM), dict(ASK)]

    await client.chat(messages)
    messages += _tool_turn("c1", "612 K")
    await client.chat(messages)
    await client.chat([dict(SYSTEM), {"role": "user", "content": "Another request."}])

    first, second, third = (call.messages for call in client.recording.calls)
    assert second[:2] == first and second[0] is first[0] and second[1] is first[1]
    assert third[0] is first[0] and third[1] is not first[1]


async def test_image_blocks_keep_their_type_and_lose_their_pixels():
    """REQ-016-04."""
    client = RecordingClient(FakeLLM())
    link = {"type": "image_url", "image_url": {"url": "https://example.org/a.png"}}
    message = {
        "role": "user",
        "content": [
            {"type": "text", "text": "T" * 4_000},
            {"type": "image_url", "image_url": {"url": PIXELS, "detail": "low"}},
            {"type": "image", "source": {"type": "base64", "data": "B" * 300}},
            link,
            "bare text",
        ],
    }

    await client.chat([message])

    recorded = client.recording.calls[0].messages[0]
    note = f"[image data omitted: {len(PIXELS)} characters]"
    assert recorded["content"] == [
        {"type": "text", "text": "T" * 4_000},
        {"type": "image_url", "image_url": {"url": note, "detail": "low"}},
        {
            "type": "image",
            "source": {"type": "base64", "data": "[image data omitted: 300 characters]"},
        },
        link,
        "bare text",
    ]
    assert estimate_tokens([recorded]) == estimate_tokens([message])
    assert message["content"][1]["image_url"]["url"] == PIXELS


async def test_a_string_of_200_characters_in_an_image_block_is_kept():
    """REQ-016-04."""
    client = RecordingClient(FakeLLM())
    block = {"type": "input_image", "image_url": "u" * 200}

    await client.chat([{"role": "user", "content": [block]}])

    assert client.recording.calls[0].messages[0]["content"] == [block]


async def test_image_data_is_kept_on_request():
    """REQ-016-04."""
    client = RecordingClient(FakeLLM(), keep_image_data=True)
    message = {"role": "user", "content": [{"type": "image_url", "image_url": {"url": PIXELS}}]}

    await client.chat([message])

    assert client.recording.calls[0].messages == [message]


async def test_a_call_that_raises_is_recorded_and_raised_again():
    """REQ-016-05."""
    overflow = LLMContextWindowError("prompt is too long", status_code=400, detail="too long")
    client = RecordingClient(FakeLLM(overflow), clock=_clock(1.0, 1.25))

    with pytest.raises(LLMContextWindowError) as raised:
        await client.chat([SYSTEM, ASK], model="medium", tools=[THERMAL])

    assert raised.value is overflow
    call = client.recording.calls[0]
    assert call.error == "LLMContextWindowError: prompt is too long"
    assert (call.messages, call.tools) == ([SYSTEM, ASK], [THERMAL.as_schema()])
    assert (call.text, call.tool_calls, call.finish_reason, call.seconds) == ("", [], None, 0.25)
    assert client.recording.loop_calls() == [] and client.recording.transcript() == []


async def test_a_secret_in_an_error_is_not_recorded():
    """REQ-016-05."""
    client = RecordingClient(FakeLLM(RuntimeError("rejected: api_key=sk-12345 is invalid")))

    with pytest.raises(RuntimeError):
        await client.chat([ASK])

    assert (
        client.recording.calls[0].error == "RuntimeError: rejected: api_key=[REDACTED] is invalid"
    )


async def test_name_and_metadata_go_into_the_recording():
    """REQ-016-06."""
    metadata = {"script": "screening", "window": None, "tags": ("pilot",)}
    client = RecordingClient(FakeLLM(), name="screening", metadata=metadata)
    metadata["script"] = "changed"

    assert client.recording.name == "screening"
    assert client.recording.metadata == {"script": "screening", "window": None, "tags": ["pilot"]}
    assert RecordingClient(FakeLLM()).recording == Recording(name="", metadata={}, calls=[])


async def test_a_compacting_loop_runs_on_the_recorder_and_its_summary_call_is_no_loop_call():
    """REQ-016-01, REQ-016-08: the live comparison records a loop that compacts."""
    client = RecordingClient(FakeLLM(_reply("## Goal\nScreen the alloys."), _reply("Done.")))
    budget = await ContextBudget.afor_alias(client, "medium", reserve_output=0)
    assert (budget.window, budget.model) == (64_000, "fake-1")
    messages = [dict(SYSTEM), dict(ASK), {"role": "assistant", "content": "note " * 60_000}]
    messages.append({"role": "user", "content": "And for Alloy 617?"})

    await Compactor(client, model="medium").chat(messages, budget=budget, tools=[THERMAL])

    summary, loop = client.recording.calls
    assert (summary.alias, summary.tools) == ("medium", [])
    assert "<transcript>" in summary.messages[-1]["content"]
    assert client.recording.loop_calls() == [loop]
    assert loop.messages == messages and len(messages) == 3


# --- RecordedCall and Recording --------------------------------------------------------


def test_the_answer_of_a_plain_reply_is_an_assistant_message():
    """REQ-016-07."""
    call = RecordedCall(alias="medium", messages=[ASK], text="Peak temperature 612 K.")

    assert call.answer() == {"role": "assistant", "content": "Peak temperature 612 K."}


def test_the_answer_of_a_tool_call_reply_can_be_sent_back_to_a_provider():
    """REQ-016-07."""
    calls = [
        {"id": "c1", "name": "thermal", "arguments": {"material": "SS316"}},
        {"id": "c2", "name": "lookup", "arguments": {}},
    ]
    silent = RecordedCall(alias="medium", messages=[ASK], tool_calls=calls, text=" \n")
    spoken = RecordedCall(alias="medium", messages=[ASK], tool_calls=calls, text="Running it.")

    assert silent.answer() == {
        "role": "assistant",
        "content": None,
        "tool_calls": [
            {
                "id": "c1",
                "type": "function",
                "function": {"name": "thermal", "arguments": '{"material": "SS316"}'},
            },
            {"id": "c2", "type": "function", "function": {"name": "lookup", "arguments": "{}"}},
        ],
    }
    assert spoken.answer()["content"] == "Running it."
    assert spoken.answer()["tool_calls"] == silent.answer()["tool_calls"]


@pytest.mark.parametrize("text", ["", "  \n"])
def test_a_call_without_text_or_tool_calls_has_no_answer(text):
    """REQ-016-07."""
    assert RecordedCall(alias="medium", messages=[ASK], text=text).answer() is None


async def test_loop_calls_are_the_answered_calls_that_offered_tools():
    """REQ-016-08."""
    recording = await _recorded_loop()
    failed = RecordedCall(alias="medium", messages=[ASK], tools=[LOOKUP], error="Boom: no")
    recording.calls.append(failed)

    assert recording.loop_calls() == recording.calls[1:4]
    assert recording.loop_calls("medium") == recording.calls[1:3]
    assert recording.loop_calls("large") == recording.calls[3:4]
    assert recording.loop_calls("vision") == []


async def test_the_transcript_is_the_last_calls_messages_and_its_plain_answer():
    """REQ-016-09."""
    recording = await _recorded_loop()

    assert recording.transcript("medium") == [
        SYSTEM,
        ASK,
        *_tool_turn("c1", "Peak temperature 612 K"),
        {"role": "assistant", "content": "Peak temperature 612 K."},
    ]
    assert len(recording.calls[2].messages) == 4


async def test_the_transcript_leaves_out_a_reply_whose_tool_calls_were_never_answered():
    """REQ-016-09."""
    recording = await _recorded_loop()

    assert recording.transcript() == [SYSTEM, ASK]
    assert recording.transcript("large") == [SYSTEM, ASK]
    assert recording.transcript() is not recording.calls[3].messages


async def test_the_transcript_of_a_loop_whose_last_reply_is_empty_is_what_it_sent():
    """REQ-016-09."""
    client = RecordingClient(FakeLLM(_reply("")))

    await client.chat([SYSTEM, ASK], tools=[THERMAL])

    assert client.recording.transcript() == [SYSTEM, ASK]


def test_a_recording_without_loop_calls_has_no_transcript():
    """REQ-016-09."""
    title = RecordedCall(alias="small", messages=[ASK], text="Thermal run")

    assert Recording(calls=[title]).transcript() == []
    assert Recording().transcript() == []


# --- The file format -------------------------------------------------------------------


async def test_the_json_form_stores_each_message_and_tool_list_once():
    """REQ-016-10."""
    recording = await _recorded_loop()
    recording.metadata["window"] = 32_000

    data = recording.to_dict()

    assert data["format"] == FORMAT_VERSION == 1
    assert (data["name"], data["metadata"]) == ("thermal", {"window": 32_000})
    assert data["messages"] == [ASK, SYSTEM, *_tool_turn("c1", "Peak temperature 612 K")]
    assert data["tools"] == [[THERMAL.as_schema()], [LOOKUP]]
    assert [row["messages"] for row in data["calls"]] == [[0], [1, 0], [1, 0, 2, 3], [1, 0]]
    assert [row["tools"] for row in data["calls"]] == [None, 0, 0, 1]
    assert data["calls"][1]["tool_calls"] == [
        {"id": "c1", "name": "thermal", "arguments": {"material": "SS316"}}
    ]
    assert json.loads(json.dumps(data)) == data


async def test_messages_that_differ_only_in_key_order_are_stored_once():
    """REQ-016-10."""
    client = RecordingClient(FakeLLM())

    await client.chat([{"role": "user", "content": "Hello."}])
    await client.chat([{"content": "Hello.", "role": "user"}])

    assert client.recording.to_dict()["messages"] == [{"role": "user", "content": "Hello."}]


async def test_a_recording_survives_its_json_form():
    """REQ-016-10."""
    recording = await _recorded_loop()
    recording.metadata["window"] = 32_000

    loaded = Recording.from_dict(json.loads(json.dumps(recording.to_dict())))

    assert loaded == recording
    assert (loaded.name, loaded.metadata) == ("thermal", {"window": 32_000})
    assert loaded.calls[2].messages[0] is loaded.calls[1].messages[0]
    assert loaded.calls[0].tools == [] and loaded.calls[0].tools is not loaded.calls[3].tools


@pytest.mark.parametrize("version", [None, 0, 2, "1"])
def test_an_unknown_format_is_refused(version):
    """REQ-016-10."""
    data = {**Recording().to_dict(), "format": version}

    with pytest.raises(ValueError, match="Unsupported recording format"):
        Recording.from_dict(data)


@pytest.mark.parametrize("file_name", ["thermal.json", "thermal.json.gz"])
async def test_a_recording_survives_a_file(tmp_path, file_name):
    """REQ-016-11."""
    recording = await _recorded_loop()
    path = tmp_path / file_name

    recording.save(str(path))

    assert Recording.load(str(path)) == recording
    assert Recording.load(path) == recording


async def test_a_plain_file_is_readable_json_with_its_characters_as_written(tmp_path):
    """REQ-016-11."""
    recording = await _recorded_loop()
    path = tmp_path / "thermal.json"

    recording.save(path)

    text = path.read_text(encoding="utf-8")
    assert json.loads(text) == recording.to_dict()
    assert "550 °C" in text and text.startswith('{\n "format": 1,')


async def test_a_gz_file_is_gzip_and_the_same_bytes_every_time(tmp_path):
    """REQ-016-11."""
    recording = await _recorded_loop()
    first, second, plain = (tmp_path / name for name in ("a.json.gz", "b.json.gz", "c.json"))

    recording.save(first)
    recording.save(second)
    recording.save(plain)

    packed = first.read_bytes()
    assert packed == second.read_bytes()
    assert gzip.decompress(packed) == plain.read_bytes()
    # No flags (so no file name) and no modification time in the header.
    assert packed[:4] == b"\x1f\x8b\x08\x00" and packed[4:8] == b"\x00" * 4
    assert len(packed) < len(plain.read_bytes())


# --- The module ------------------------------------------------------------------------


def test_the_kit_is_imported_by_name_and_does_not_import_the_client():
    """REQ-016-12."""
    tree = ast.parse(Path(compaction_eval.__file__).read_text(encoding="utf-8"))
    runtime_imports = [
        node.module for node in tree.body if isinstance(node, ast.ImportFrom) and node.level == 1
    ]

    assert "client" not in runtime_imports
    assert not {"RecordingClient", "Recording", "RecordedCall"} & set(llm_client.__all__)
