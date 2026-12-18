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

"""When the loop compacts: ``ORCHESTRATOR_COMPACTION`` and ``agent_loop._ContextKeeper``.

Before each LLM call the loop estimates the request. Over the threshold it compacts
the conversation; over the hard limit it stubs old tool results in the request only;
and a request the provider refuses for its size is condensed and retried once. See
``docs/design/context-compaction.md``, sections 5.3, 7.3 and 8.5.
"""

from __future__ import annotations

import copy
import json
import logging
from types import SimpleNamespace
from typing import Any, Dict, List, Optional

import pytest
import test_compaction_commit
from prometheus_api.llm_client import (
    ChatResponse,
    ContextBudget,
    LLMContextWindowError,
    LLMProviderError,
    UsageAnchor,
    parse_finish_reason,
    parse_tool_calls,
)
from test_agent_loop import CAPABILITIES, assert_transcript_valid, reply, tool_call
from test_compaction_commit import CONV, KEY, SUMMARY, _begin, _call, _stub

from conversation_store import merge_conversation, store_conversation
from orchestrator import agent_loop, chat_flow, runtime, task_tracking
from orchestrator.models import ConversationRequest

# The store tests' fake Valkey, which also collects the status messages.
valkey = test_compaction_commit.valkey

# Windows for the tests, with the thresholds they give (70 % and 90 % of the window
# less 4,096 answer tokens). The system prompt and the tool schemas take about 1,500.
SMALL = 9_000  # threshold 3,432, hard limit 4,413, tail 1,716
MEDIUM = 11_239  # threshold 5,000, hard limit 6,428, tail 2,500
LARGE = 24_096  # threshold 14,000, hard limit 18,000, tail 7,000
CONDENSING = "Condensing earlier turns."
DECIDING = "Deciding the next step."
TOO_LONG = LLMContextWindowError("prompt is too long", status_code=400, detail="prompt is too long")


class FakeLLM:
    """Stands in for ``runtime.create_llm()``. A loop call (``medium``) pops a scripted
    step: a reply, a ``(reply, usage)`` pair or an error. A usage that is a number is a
    provider that counts that many tokens for each token of the loop's own estimate of
    the request, as a real one does with a steady ratio. ``chat`` is the summary call."""

    def __init__(self, script: List[Any], *, window: Optional[int], summary: Any = SUMMARY):
        self.script, self.window, self.summary = list(script), window, summary
        self.requests: List[List[Dict[str, Any]]] = []
        self.tools: List[Any] = []
        self.summaries: List[str] = []
        self.limits: List[Optional[int]] = []
        self.lookups: List[str] = []

    def __call__(self) -> "FakeLLM":
        return self

    async def __aenter__(self) -> "FakeLLM":
        return self

    async def __aexit__(self, *args: Any) -> None:
        return None

    async def context_window(self, alias: str) -> Optional[int]:
        self.lookups.append(alias)
        return self.window

    async def resolve_model(self, alias: str) -> str:
        return ""  # no tokenizer: an estimate is one token per four characters

    async def small(self, *args: Any, **kwargs: Any) -> SimpleNamespace:
        return SimpleNamespace(text="Test title")

    async def medium(self, messages: List[Dict[str, Any]], **kwargs: Any) -> ChatResponse:
        assert kwargs["tool_choice"] == "auto" and kwargs["max_tokens"] == 4096
        self.requests.append(copy.deepcopy(messages))
        self.tools.append(kwargs["tools"])
        step = self.script.pop(0)
        if isinstance(step, Exception):
            raise step
        raw, usage = step if isinstance(step, tuple) else (step, None)
        if isinstance(usage, float):
            local = ContextBudget(window=None).estimate(messages, tools=kwargs["tools"])
            usage = {"prompt_tokens": round(usage * local)}
        return ChatResponse(
            text=raw["choices"][0]["message"].get("content") or "",
            model_alias="medium",
            provider_model=None,
            usage=usage,
            raw=raw,
            tool_calls=parse_tool_calls(raw),
            finish_reason=parse_finish_reason(raw),
        )

    async def chat(self, messages: List[Dict[str, Any]], **kwargs: Any) -> ChatResponse:
        # The output limit is the compactor's: none when the window is unknown.
        assert set(kwargs) == {"model"} | ({"max_tokens"} if self.window else set()) and kwargs["model"] == "medium"
        self.summaries.append(messages[-1]["content"])
        self.limits.append(kwargs.get("max_tokens"))
        if isinstance(self.summary, Exception):
            raise self.summary
        return ChatResponse(text=self.summary, model_alias="medium", provider_model=None, usage=None, raw=None)


def _thermal(params: Dict[str, Any]) -> Dict[str, Any]:
    """A skill result that the loop stores as about 2,000 tokens. Its artifact adds a
    line to the system prompt of the next call."""
    temperature = params["temperature_c"]
    message = f"Peak temperature at {temperature} C is 612 K\n" + "node data " * 400
    artifact = {
        "artifact_id": f"field-{temperature}",
        "name": f"field_{temperature}.e",
        "mime_type": "application/x-exodus",
        "uri": f"deeplynx://organizations/1/projects/1/items/{temperature}",
    }
    return {"result": {"status": "success", "message": message, "values": "v" * 9_000, "artifacts": [artifact]}}


def _thermal_call(temperature: int) -> Dict[str, Any]:
    arguments = {"material_id": "SS316", "temperature_c": temperature}
    return reply(calls=[tool_call("analyze_thermal", arguments, f"t{temperature}")])


def _thermal_stub(temperature: int) -> str:
    return (
        f"[analyze_thermal] succeeded → artifacts field-{temperature} (application/x-exodus) "
        f'"Peak temperature at {temperature} C is 612 K"'
    )


@pytest.fixture
def loop(valkey, monkeypatch):
    async def get_capabilities():
        return list(CAPABILITIES)

    async def invoke(skill_id, params, conversation_id, emit_status=True):
        return {"skill_id": skill_id, **_thermal(params)}

    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", False)
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION", "true")
    monkeypatch.setattr(agent_loop, "get_capability_cache", lambda: SimpleNamespace(get_capabilities=get_capabilities))
    monkeypatch.setattr(agent_loop, "invoke_skill", invoke)
    llms: List[FakeLLM] = []

    def script(steps: List[Any], *, window: Optional[int], summary: Any = SUMMARY) -> FakeLLM:
        llm = FakeLLM(steps, window=window, summary=summary)
        llms.append(llm)
        monkeypatch.setattr(runtime, "create_llm", llm)
        return llm

    async def send(query: str):
        task_tracking.begin_turn(CONV, query)
        return await chat_flow.chat(ConversationRequest(conversation_id=CONV, query=query))

    yield SimpleNamespace(valkey=valkey, script=script, send=send)
    for llm in llms:
        assert llm.script == [], f"{len(llm.script)} scripted LLM step(s) never ran"


def _old_turn(name: str, answer: Optional[str] = None, tool: bool = True) -> None:
    """A finished turn in storage: a request, a 4,000-token tool result and an answer."""
    state = _begin(f"question {name}")
    state["llm_messages"] += [
        *(_call(name) if tool else []),
        {"role": "assistant", "content": answer or f"answer {name}"},
    ]
    store_conversation(CONV, state)


def _results(messages: List[Dict[str, Any]]) -> List[str]:
    """Each tool result of *messages*: its stub, or ``"whole"`` when it is not stubbed."""
    contents = [message["content"] for message in messages if message["role"] == "tool"]
    return ["whole" if "node data" in content else content for content in contents]


def _stored(loop: SimpleNamespace) -> Dict[str, Any]:
    return json.loads(loop.valkey.store[KEY])


# --- the flag --------------------------------------------------------------------


@pytest.mark.parametrize(
    "value, enabled",
    [
        (None, False),
        ("", False),
        ("false", False),
        ("0", False),
        ("true", True),
        (" True ", True),
        ("1", True),
        ("yes", True),
    ],
)
def test_compaction_is_off_unless_the_environment_turns_it_on(monkeypatch, value, enabled):
    monkeypatch.delenv("ORCHESTRATOR_COMPACTION", raising=False)
    if value is not None:
        monkeypatch.setenv("ORCHESTRATOR_COMPACTION", value)

    assert runtime.compaction_enabled() is enabled


@pytest.mark.parametrize(
    "value, tokens", [(None, None), ("", None), ("  ", None), ("32000", 32_000), (" 400000 ", 400_000)]
)
def test_the_threshold_in_tokens_is_a_setting_of_the_deployment(monkeypatch, value, tokens):
    monkeypatch.delenv("ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS", raising=False)
    if value is not None:
        monkeypatch.setenv("ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS", value)

    assert runtime.compaction_threshold_tokens() == tokens


@pytest.mark.parametrize("value", ["0", "-5", "32k", "1.5", "none", "³²"])
def test_a_threshold_that_is_not_a_positive_number_of_tokens_is_refused(monkeypatch, value):
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS", value)

    with pytest.raises(ValueError, match=f"ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS is a positive number.*{value!r}"):
        runtime.compaction_threshold_tokens()


@pytest.mark.asyncio
async def test_with_the_flag_off_a_long_conversation_is_sent_whole(loop, monkeypatch):
    monkeypatch.delenv("ORCHESTRATOR_COMPACTION")
    for name in "abcd":
        _old_turn(name)
    llm = loop.script([reply("Answer e.")], window=SMALL)

    response = await loop.send("question e")

    assert response.message == "Answer e."
    assert _results(llm.requests[0]) == ["whole"] * 4
    # Nothing was measured, locked or summarised, and nothing is said about a trigger.
    assert (llm.lookups, llm.summaries, loop.valkey.lock_calls) == ([], [], [])
    stored = _stored(loop)
    assert (stored["compaction"], stored["compaction_trigger"], stored["token_calibration"]) == (None, None, None)


@pytest.mark.asyncio
async def test_with_the_flag_off_a_refused_request_fails_as_before(loop, monkeypatch):
    monkeypatch.delenv("ORCHESTRATOR_COMPACTION")
    for name in "abcd":
        _old_turn(name)
    llm = loop.script([TOO_LONG], window=None)

    response = await loop.send("question e")

    assert (response.status, response.message) == ("error", "Error processing request: prompt is too long")
    assert len(llm.requests) == 1 and llm.summaries == []


# --- before the call -------------------------------------------------------------


@pytest.mark.asyncio
async def test_under_the_threshold_the_request_is_sent_as_it_is(loop):
    for name in "abcd":
        _old_turn(name)
    llm = loop.script([reply("Answer e.")], window=200_000)

    await loop.send("question e")

    assert llm.lookups == ["medium"]
    assert _results(llm.requests[0]) == ["whole"] * 4
    assert (llm.summaries, loop.valkey.lock_calls) == ([], [])
    assert CONDENSING not in loop.valkey.statuses


@pytest.mark.asyncio
async def test_over_the_threshold_the_closed_turns_are_summarised_before_the_call(loop):
    # Two long answers: stubbing the tool results alone does not get under the threshold.
    for name in "ab":
        _old_turn(name, answer="A long answer. " * 270)
    _old_turn("c")
    llm = loop.script([reply("Answer d.")], window=SMALL)

    response = await loop.send("question d")

    assert (response.status, response.message) == ("answer", "Answer d.")
    assert len(llm.summaries) == 1 and "question a" in llm.summaries[0]
    # The summary may take what the window leaves after its request.
    assert SMALL // 2 < llm.limits[0] < SMALL - len(llm.summaries[0]) // 4
    (request,) = llm.requests
    assert [message["role"] for message in request] == ["system", "user", "assistant", "user"]
    assert SUMMARY in request[1]["content"]
    assert [message["content"] for message in request[2:]] == ["answer c", "question d"]
    assert_transcript_valid(request[1:])
    # The user sees why this step takes longer, and then that the model is asked.
    assert [status for status in loop.valkey.statuses if status in (CONDENSING, DECIDING)] == [CONDENSING, DECIDING]
    # The turn's own store keeps the record and adds its messages to what is left.
    stored = _stored(loop)
    assert (stored["compaction"]["generation"], stored["compaction"]["retry_above"]) == (1, None)
    assert [message["content"] for message in stored["llm_messages"]] == ["answer c", "question d", "Answer d."]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "window, setting, summaries, compacted",
    [
        # The threshold of ``SMALL``, set for a window that is far from full, or unknown.
        (200_000, "3432", 1, True),
        (None, "3432", 1, True),
        # The request is estimated at 15,723 tokens: one less, and stubbing its old
        # results is the whole compaction; at the threshold there is nothing to do.
        (200_000, "15722", 0, True),
        (200_000, "15723", 0, False),
        # A setting never raises the threshold that the window gives.
        (SMALL, "1000000", 1, True),
    ],
)
async def test_a_threshold_in_tokens_compacts_before_the_window_is_full(
    loop, monkeypatch, window, setting, summaries, compacted
):
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS", setting)
    for name in "ab":
        _old_turn(name, answer="A long answer. " * 270)
    _old_turn("c")
    llm = loop.script([reply("Answer d.")], window=window)

    response = await loop.send("question d")

    assert (response.status, response.message) == ("answer", "Answer d.")
    assert len(llm.summaries) == summaries
    (request,) = llm.requests
    if summaries:
        assert [message["role"] for message in request] == ["system", "user", "assistant", "user"]
        assert SUMMARY in request[1]["content"]
        assert [message["content"] for message in request[2:]] == ["answer c", "question d"]
    else:
        assert len(request) == 14
        assert _results(request) == ([_stub("a"), _stub("b"), "whole"] if compacted else ["whole"] * 3)
    assert (_stored(loop).get("compaction") or {}).get("generation") == (1 if compacted else None)
    assert (CONDENSING in loop.valkey.statuses) is compacted


@pytest.mark.asyncio
async def test_the_tool_schemas_count_toward_the_estimate(loop):
    for name in "ab":
        _old_turn(name)
    before = loop.valkey.store[KEY]
    probe = loop.script([reply("Answer c.")], window=200_000)
    await loop.send("question c")
    loop.valkey.store[KEY] = before
    budget = ContextBudget(window=200_000, reserve_output=4096)
    messages_only = budget.estimate(probe.requests[0])
    assert budget.estimate(probe.requests[0], tools=probe.tools[0]) > messages_only + 200
    # A threshold just above the messages' estimate: only the schemas put the request over it.
    llm = loop.script([reply("Answer c.")], window=int((messages_only + 100) / 0.7) + 4096 + 2)

    await loop.send("question c")

    # The tail has room for the newest request and the answer before it, not for a 4,000-token result.
    assert len(loop.valkey.lock_calls) == 1 and _results(llm.requests[0]) == [_stub("a"), _stub("b")]


@pytest.mark.asyncio
async def test_the_tool_schemas_count_against_the_tail(loop):
    answer = "word " * 80
    for name in "ab":
        _old_turn(name, answer=answer, tool=False)
    before = loop.valkey.store[KEY]
    probe = loop.script([reply("Answer c.")], window=200_000)
    await loop.send("question c")
    loop.valkey.store[KEY] = before
    sizes = ContextBudget(window=None)
    system, turns = probe.requests[0][:1], probe.requests[0][1:]
    floor, rest = sizes.estimate(system, tools=probe.tools[0]), sizes.estimate(turns)
    # A threshold just under the request, which the system prompt and the schemas nearly fill.
    window = int((floor + rest - 10) / 0.7) + 4096 + 2
    budget = ContextBudget(window=window, reserve_output=4096)
    without_schemas = sizes.estimate(system) + budget.summary_tokens
    assert budget.tail_for(floor + budget.summary_tokens) < 10 and budget.tail_for(without_schemas) > rest
    llm = loop.script([reply("Answer c.")], window=window)

    await loop.send("question c")

    # No room for a tail: it is the last exchange alone, and what is before it is summarised.
    # A tail that left the schemas out would hold both old turns, with nothing to compact.
    assert len(llm.summaries) == 1
    assert [message["content"] for message in llm.requests[0][2:]] == [answer, "question c"]


@pytest.mark.asyncio
async def test_a_compaction_that_gets_under_the_hard_limit_leaves_the_request_whole(loop):
    """The third request is over the hard limit. Summarising the closed turn gets it
    under, so the task's own results are sent as they are."""
    _old_turn("a", answer="A long answer. " * 267, tool=False)  # about 1,000 tokens
    _old_turn("b", tool=False)
    llm = loop.script([_thermal_call(100), _thermal_call(200), reply("Done.")], window=MEDIUM)

    await loop.send("Run SS316 at two temperatures")

    assert len(llm.summaries) == 1 and "question a" in llm.summaries[0]
    assert [_results(request) for request in llm.requests] == [[], ["whole"], ["whole", "whole"]]
    assert SUMMARY in llm.requests[2][1]["content"]
    # The task alone is over the threshold of 5,000, so this compaction did not get under it:
    # the next one waits until the request has grown by 1,250 tokens.
    record = _stored(loop)["compaction"]
    assert record["tokens_after"] > 5_000 and record["retry_above"] == record["tokens_after"] + 1_250


@pytest.mark.asyncio
async def test_the_records_mark_is_in_the_providers_tokens(loop):
    """The last answer always stays verbatim. Here it is 6,000 tokens by the estimate,
    which the provider counts twice: with the system prompt and the tools it is over
    the threshold of 14,000 whatever is summarised."""
    state = _begin("An early question. " * 60)
    state["llm_messages"].append({"role": "assistant", "content": "An early answer. " * 60})
    store_conversation(CONV, state)
    _old_turn("b", answer="A long answer. " * 1_600, tool=False)
    llm = loop.script(
        [(reply("Answer c."), 2.0), (reply("Answer d. " * 800), 2.0), (reply("Answer e."), 2.0)], window=LARGE
    )
    document = _stored(loop)
    document["token_calibration"] = {"model": "", "ratio": 2.0}
    loop.valkey.store[KEY] = json.dumps(document)

    await loop.send("question c")
    first = _stored(loop)["compaction"]
    # By the estimate alone the request is under 9,000 tokens, and nothing would compact.
    plain = ContextBudget(window=None).estimate(llm.requests[0], tools=llm.tools[0])
    assert plain < 9_000 and first["generation"] == 1
    # The record counts what the provider counts, and so does its mark: 3,500 more.
    assert first["tokens_after"] == 2 * plain > 14_000
    assert first["retry_above"] == first["tokens_after"] + 3_500

    # A short answer and a question are not 3,500 of the provider's tokens.
    await loop.send("question d")
    assert (_stored(loop)["compaction"]["generation"], len(loop.valkey.lock_calls)) == (1, 1)

    # Answer d is 2,000 tokens by the estimate and 4,000 for the provider: over the mark.
    await loop.send("question e")
    assert (_stored(loop)["compaction"]["generation"], len(loop.valkey.lock_calls)) == (2, 2)


@pytest.mark.asyncio
async def test_stubbing_the_old_results_is_the_whole_compaction_when_it_fits(loop):
    for name in "abcd":
        _old_turn(name)
    llm = loop.script([reply("Answer e.")], window=LARGE)

    await loop.send("question e")

    assert llm.summaries == []
    assert _results(llm.requests[0]) == [_stub("a"), _stub("b"), _stub("c"), "whole"]
    stored = _stored(loop)
    assert stored["compaction"]["summary"] is None
    assert _results(stored["llm_messages"]) == [_stub("a"), _stub("b"), _stub("c"), "whole"]
    assert loop.valkey.statuses.count(CONDENSING) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("grown, compacts", [(0, False), (1, True)])
async def test_a_conversation_whose_last_compaction_did_not_help_waits_for_more(loop, grown, compacts):
    for name in "abcde":
        _old_turn(name)
    before = loop.valkey.store[KEY]
    probe = loop.script([reply("Answer f.")], window=None)
    await loop.send("question f")
    loop.valkey.store[KEY] = before
    request = ContextBudget(window=LARGE, reserve_output=4096).estimate(probe.requests[0], tools=probe.tools[0])
    document = _stored(loop)
    # The mark of a compaction that stayed over the threshold: none before the request is above it.
    document["compaction"] = {"generation": 1, "based_on": 0, "summary": None, "retry_above": request - grown}
    loop.valkey.store[KEY] = json.dumps(document)
    llm = loop.script([reply("Answer f.")], window=LARGE)

    await loop.send("question f")

    assert len(loop.valkey.lock_calls) == (1 if compacts else 0)
    # A compaction that gets under the threshold leaves no mark.
    assert _stored(loop)["compaction"]["retry_above"] == (None if compacts else request)
    # Over the hard limit the request is stubbed all the same, in the request only.
    assert _results(llm.requests[0]) == [_stub("a"), _stub("b"), _stub("c"), _stub("d"), "whole"]
    assert _results(_stored(loop)["llm_messages"]) == (
        [_stub("a"), _stub("b"), _stub("c"), _stub("d"), "whole"] if compacts else ["whole"] * 5
    )
    assert _stored(loop)["compaction"]["generation"] == (2 if compacts else 1)


@pytest.mark.asyncio
async def test_a_compaction_that_leaves_the_request_over_the_threshold_waits_for_it_to_grow(loop):
    """The last answer always stays verbatim. When it alone is over the threshold, a
    compaction cannot help, and the conversation pays for the next one only when there
    is more to take out."""
    long_answer = "A long answer. " * 1_000  # about 3,750 tokens
    state = _begin("An early question. " * 60)
    state["llm_messages"].append({"role": "assistant", "content": "An early answer. " * 60})
    store_conversation(CONV, state)
    _old_turn("b", answer=long_answer, tool=False)
    llm = loop.script([reply(long_answer), reply("Answer d."), reply("Answer e.")], window=SMALL)

    await loop.send("question c")
    first = _stored(loop)["compaction"]
    # Still over the threshold of 3,432: the next compaction waits for 858 tokens more.
    assert first["generation"] == 1 and first["tokens_after"] > 3_432
    assert first["retry_above"] == first["tokens_after"] + 858

    # The answer to question c is 3,750 tokens more, so turn c is summarised too.
    await loop.send("question d")
    second = _stored(loop)["compaction"]
    assert (second["generation"], second["retry_above"]) == (2, second["tokens_after"] + 858)

    await loop.send("question e")
    # A short answer and a question are not 858 tokens: no third compaction, although the
    # request is still over the threshold.
    assert (_stored(loop)["compaction"]["generation"], len(llm.summaries), len(loop.valkey.lock_calls)) == (2, 2, 2)
    assert [message["content"] for message in llm.requests[2][2:]] == [
        long_answer,
        "question d",
        "Answer d.",
        "question e",
    ]


@pytest.mark.asyncio
async def test_a_task_larger_than_the_budget_is_stubbed_in_the_request_only(loop):
    """Nothing of the task in progress may be compacted (design section 8.5)."""
    steps = [
        (_thermal_call(100), {"prompt_tokens": 1_500}),
        (_thermal_call(200), {"prompt_tokens": 3_600}),
        (_thermal_call(300), {"prompt_tokens": 5_700}),
        # What the provider counted for the stubbed request, not for the transcript.
        (_thermal_call(400), {"prompt_tokens": 3_800}),
        reply("All four runs peak at 612 K."),
    ]
    llm = loop.script(steps, window=MEDIUM)

    response = await loop.send("Run SS316 at four temperatures")

    assert response.status == "completed"
    assert [_results(request) for request in llm.requests] == [
        [],
        ["whole"],
        ["whole", "whole"],  # over the threshold, under the hard limit
        [_thermal_stub(100), _thermal_stub(200), "whole"],
        [_thermal_stub(100), _thermal_stub(200), _thermal_stub(300), "whole"],
    ]
    for request in llm.requests:
        assert_transcript_valid(request[1:])
    # Each call holds a result of about 2,100 tokens more than the one before, and a try
    # that found nothing waits for 1,250: calls three to five each look for a closed turn.
    assert len(loop.valkey.lock_calls) == 3
    # The window is looked up once for the five calls.
    assert llm.lookups == ["medium"]
    assert (llm.summaries, CONDENSING in loop.valkey.statuses) == ([], False)
    stored = _stored(loop)
    assert stored["compaction"] is None and _results(stored["llm_messages"]) == ["whole"] * 4


@pytest.mark.asyncio
async def test_a_try_that_found_nothing_is_repeated_only_when_the_request_has_grown(loop):
    steps = [
        _thermal_call(100),
        _thermal_call(200),
        _thermal_call(300),
        reply(calls=[tool_call("teleport", {}, "x")]),
        reply("Done."),
    ]
    llm = loop.script(steps, window=MEDIUM)

    await loop.send("Run SS316 at three temperatures")

    # Requests three and four each hold a result of about 2,100 tokens more, and a try that
    # found nothing waits for 1,250. Request five holds only the error of the unknown tool
    # more, so it does not look again.
    assert len(loop.valkey.lock_calls) == 2
    assert llm.summaries == [] and _stored(loop)["compaction"] is None


def test_a_try_is_repeated_above_its_mark_and_not_at_it():
    keeper = agent_loop._ContextKeeper(None)
    keeper.budget = ContextBudget(window=MEDIUM, reserve_output=4096)
    keeper.retry_above = 6_000
    messages = [{"role": "system", "content": "You are an assistant."}, {"role": "user", "content": "question"}]

    assert not keeper._may_compact({}, messages, (), 6_000)
    assert keeper._may_compact({}, messages, (), 6_001)


@pytest.mark.asyncio
async def test_a_try_that_another_turns_lock_stopped_does_not_hold_back_later_compactions(loop, monkeypatch):
    for name in "ab":
        _old_turn(name)
    loop.valkey.locks["compaction-lock:c1"] = object()  # another turn is compacting

    async def invoke(skill_id, params, conversation_id, emit_status=True):
        loop.valkey.locks.clear()  # and is done by the time the skill has run
        return {"skill_id": skill_id, **_thermal(params)}

    monkeypatch.setattr(agent_loop, "invoke_skill", invoke)
    llm = loop.script([_thermal_call(100), _thermal_call(200), reply("Done.")], window=MEDIUM)

    await loop.send("question c")

    # Request one: the lock is taken, so nothing is compacted and the try leaves its mark,
    # 1,250 tokens above a request of about 9,600. It is sent with the old results stubbed.
    # Request two is above the mark, and stubbing the old results in storage gets it under
    # the threshold. Request three is over the threshold again, far under that mark, and
    # the old turns are summarised all the same: a compaction that worked ends the wait.
    assert len(loop.valkey.lock_calls) == 3 and len(llm.summaries) == 1
    assert [_results(request) for request in llm.requests] == [
        [_stub("a"), _stub("b")],
        [_stub("a"), _stub("b"), "whole"],
        ["whole", "whole"],
    ]
    assert SUMMARY in llm.requests[2][1]["content"]


@pytest.mark.asyncio
async def test_a_system_prompt_and_tools_over_the_threshold_turn_compaction_off(loop, caplog):
    for name in "ab":
        _old_turn(name)
    llm = loop.script([_thermal_call(100), reply("Done.")], window=5_500)  # threshold 982

    with caplog.at_level(logging.WARNING, logger="orchestrator.agent_loop"):
        await loop.send("question c")

    assert caplog.text.count("Context compaction is off: the system prompt and tools take") == 1
    assert loop.valkey.lock_calls == [] and llm.summaries == []
    # Over the hard limit all the same: the request is stubbed up to its tail of 491 tokens.
    assert _results(llm.requests[0]) == [_stub("a"), _stub("b")]
    assert _results(llm.requests[1]) == [_stub("a"), _stub("b"), "whole"]


# --- the provider's own count ----------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize("usage, tries", [(None, 0), ({"prompt_tokens": 13_000}, 1)])
async def test_the_providers_count_of_the_previous_call_replaces_the_estimate(loop, usage, tries):
    """The estimate of the second request is about 3,600 tokens. The provider counted
    13,000 for the first, so with the new tool result it is over the threshold."""
    llm = loop.script([(_thermal_call(100), usage), reply("Done.")], window=LARGE)

    await loop.send("Run SS316 at 100 C")

    assert len(loop.valkey.lock_calls) == tries
    assert _results(llm.requests[1]) == ["whole"]


@pytest.mark.asyncio
async def test_a_request_over_the_hard_limit_with_nothing_to_stub_still_anchors_the_next(loop):
    task_tracking.begin_turn(CONV, "question")
    state = chat_flow._new_state(CONV, None)
    state["llm_messages"].append({"role": "user", "content": "A long question. " * 1_500})
    llm = loop.script([(reply("Answer."), {"prompt_tokens": 6_500})], window=SMALL)
    keeper = agent_loop._ContextKeeper(llm)
    system = {"role": "system", "content": "system"}

    await keeper.chat(state, system, [], lambda m: llm.medium(m, tools=[], tool_choice="auto", max_tokens=4096))

    # What was sent is the view itself, so the provider's count is for the view.
    usage, counted = keeper.anchor
    assert (usage.prompt_tokens, usage.message_count) == (6_500, 2) and counted == llm.requests[0]


def test_a_count_for_messages_that_no_longer_start_the_view_is_not_used():
    keeper = agent_loop._ContextKeeper(None)
    system = {"role": "system", "content": "system"}
    first, second, third = ({"role": "user", "content": f"question {number}"} for number in (1, 2, 3))
    usage = UsageAnchor(prompt_tokens=14_500, message_count=3)
    keeper.anchor = (usage, [system, first, second])

    # The system prompt is not compared: it gains a line for each new artifact.
    assert keeper._usage_anchor([{"role": "system", "content": "longer"}, first, second, third]) is usage
    # Another turn's message merged in before the newest, or a compaction took one out.
    assert keeper._usage_anchor([system, first, third, second]) is None
    assert keeper._usage_anchor([system, second, third]) is None


# --- the message limit -----------------------------------------------------------


@pytest.mark.asyncio
async def test_with_the_flag_on_no_turn_is_dropped_at_the_message_limit(loop, monkeypatch):
    for index in range(45):
        _old_turn(f"{index:02d}", tool=False)
    # 90 stored messages, far under the window's share: nothing to compact, nothing trimmed.
    llm = loop.script([(_thermal_call(100), None), reply("Done.")], window=200_000)

    await loop.send("Run SS316 at 100 C")

    assert [len(request) for request in llm.requests] == [92, 94]
    assert llm.requests[1][1]["content"] == "question 00"
    stored = _stored(loop)
    assert len(stored["llm_messages"]) == 94 > agent_loop.MAX_TRANSCRIPT_MESSAGES
    assert stored["llm_messages"][0]["content"] == "question 00" and stored["compaction_trigger"] is True
    assert loop.valkey.lock_calls == []


@pytest.mark.asyncio
async def test_where_nothing_triggers_a_compaction_the_message_limit_stays(loop, caplog):
    for index in range(45):
        _old_turn(f"{index:02d}", tool=False)
    # The flag is on, the window is unknown and no threshold is set: no compaction would
    # ever run, so the transcript is bounded as it is with the flag off.
    llm = loop.script([(_thermal_call(100), None), reply("Done."), reply("Again.")], window=None)

    with caplog.at_level(logging.WARNING, logger="orchestrator.agent_loop"):
        await loop.send("Run SS316 at 100 C")
        await loop.send("And once more")

    assert [len(request) for request in llm.requests] == [80, 80, 80]
    assert llm.requests[0][1]["content"] == "question 06"
    assert llm.requests[1][1]["content"] == "question 07"
    stored = _stored(loop)
    assert len(stored["llm_messages"]) <= agent_loop.MAX_TRANSCRIPT_MESSAGES
    assert stored["compaction_trigger"] is False and stored["compaction"] is None
    # Said once for the conversation, not on each of its turns.
    assert caplog.text.count("Nothing triggers a context compaction") == 1
    assert "ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS is not set" in caplog.text


@pytest.mark.asyncio
async def test_a_threshold_is_a_trigger_for_an_unknown_window_so_nothing_is_trimmed(loop, monkeypatch, caplog):
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS", "100000")
    for index in range(45):
        _old_turn(f"{index:02d}", tool=False)
    llm = loop.script([(_thermal_call(100), None), reply("Done.")], window=None)

    with caplog.at_level(logging.WARNING, logger="orchestrator.agent_loop"):
        await loop.send("Run SS316 at 100 C")

    assert [len(request) for request in llm.requests] == [92, 94]
    assert _stored(loop)["compaction_trigger"] is True
    assert "Nothing triggers a context compaction" not in caplog.text


@pytest.mark.asyncio
async def test_the_message_limit_follows_the_trigger_from_turn_to_turn(loop):
    for index in range(45):
        _old_turn(f"{index:02d}", tool=False)

    # No trigger: the turn trims.
    loop.script([reply("Answer a.")], window=None)
    await loop.send("question a")
    assert (_stored(loop)["compaction_trigger"], len(_stored(loop)["llm_messages"])) == (False, 80)

    # The deployment declares the window: from this turn on nothing is trimmed. What the
    # turn's start dropped from its own copy, still under the old answer, comes back
    # from storage when the turn is stored.
    llm = loop.script([reply("Answer b.")], window=200_000)
    await loop.send("question b")
    assert len(llm.requests[0]) == 80
    assert (_stored(loop)["compaction_trigger"], len(_stored(loop)["llm_messages"])) == (True, 82)
    llm = loop.script([reply("Answer c.")], window=200_000)
    await loop.send("question c")
    assert len(llm.requests[0]) == 84 and len(_stored(loop)["llm_messages"]) == 84

    # And back: the window is unknown again, and the limit is too.
    loop.script([reply("Answer d.")], window=None)
    await loop.send("question d")
    stored = _stored(loop)
    assert stored["compaction_trigger"] is False and len(stored["llm_messages"]) <= agent_loop.MAX_TRANSCRIPT_MESSAGES


@pytest.mark.asyncio
async def test_with_the_flag_off_the_oldest_turns_are_dropped_at_the_message_limit(loop, monkeypatch):
    for index in range(45):
        _old_turn(f"{index:02d}", tool=False)
    monkeypatch.delenv("ORCHESTRATOR_COMPACTION")
    llm = loop.script([(_thermal_call(100), None), reply("Done.")], window=None)

    await loop.send("Run SS316 at 100 C")

    # 80 messages and the system prompt; the call and its result push one more turn out.
    assert [len(request) for request in llm.requests] == [80, 80]
    assert llm.requests[0][1]["content"] == "question 06"
    assert llm.requests[1][1]["content"] == "question 07"
    assert len(_stored(loop)["llm_messages"]) <= agent_loop.MAX_TRANSCRIPT_MESSAGES


@pytest.mark.parametrize(
    "enabled, trigger, kept",
    [(True, None, 121), (True, True, 121), (True, False, 79), (False, None, 79), (False, True, 79)],
)
def test_a_stores_merge_is_bounded_where_compaction_does_not_bound_it(monkeypatch, enabled, trigger, kept):
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION", "true" if enabled else "false")
    earlier = [
        {"role": role, "content": f"{role} {index}", "turn_id": f"T{index}", "stored_at": float(index)}
        for index in range(60)
        for role in ("user", "assistant")
    ]
    local = {
        "conversation_history": [],
        "llm_messages": [{"role": "user", "content": "new", "turn_id": "N"}],
        "compaction_trigger": trigger,
    }

    merged = merge_conversation(
        {"conversation_history": [], "llm_messages": earlier}, local, turn_id="N", started_at=100.0
    )

    assert len(merged["llm_messages"]) == kept
    assert merged["llm_messages"][-1]["content"] == "new"


def test_a_stores_merge_takes_the_trigger_of_the_turn_that_owns_the_state(monkeypatch):
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION", "true")
    earlier = [
        {"role": role, "content": f"{role} {index}", "turn_id": f"T{index}", "stored_at": float(index)}
        for index in range(60)
        for role in ("user", "assistant")
    ]
    # A turn that started later has stored its state and found no trigger; this older
    # turn, which still believes there is one, stores after it.
    stored = {
        "conversation_history": [],
        "llm_messages": earlier,
        "state_turn_id": "NEWER",
        "state_turn_started_at": 200.0,
        "compaction_trigger": False,
    }
    local = {
        "conversation_history": [],
        "llm_messages": [{"role": "user", "content": "mine", "turn_id": "OLDER"}],
        "compaction_trigger": True,
    }

    merged = merge_conversation(stored, local, turn_id="OLDER", started_at=100.0)

    assert merged["compaction_trigger"] is False
    assert len(merged["llm_messages"]) <= agent_loop.MAX_TRANSCRIPT_MESSAGES


# --- calibration: the provider's tokens per token of the estimate -----------------


@pytest.mark.asyncio
async def test_the_first_call_of_a_turn_is_measured_in_the_providers_tokens(loop):
    for name in "ab":
        _old_turn(name)
    llm = loop.script([(reply("Answer c."), 1.6), (reply("Answer d."), 1.6)], window=LARGE)

    # Under 10,000 tokens by the estimate and nothing known about the provider yet: the
    # request is under the threshold of 14,000 and is sent whole.
    await loop.send("question c")
    assert loop.valkey.lock_calls == [] and _results(llm.requests[0]) == ["whole"] * 2
    assert _stored(loop)["token_calibration"] == {"model": "", "ratio": pytest.approx(1.6, abs=0.001)}

    # The provider counted over 15,000 for it. The next turn starts with that ratio, so
    # its first request is compacted before it is sent, not once a call has reported usage.
    await loop.send("question d")
    assert len(loop.valkey.lock_calls) == 1
    assert _results(llm.requests[1]) == [_stub("a"), _stub("b")]
    plain = ContextBudget(window=None).estimate(llm.requests[0], tools=llm.tools[0])
    assert plain < 10_000 and 1.6 * plain > 15_000


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "kept, tries",
    [
        ({"model": "", "ratio": 1.6}, 1),
        # Measured on another model, or not a ratio: the turn starts without one.
        ({"model": "openai/another-model", "ratio": 1.6}, 0),
        ({"model": "", "ratio": "1.6"}, 0),
        ({"ratio": 1.6}, 0),
        (None, 0),
    ],
)
async def test_a_turn_starts_with_the_calibration_its_conversation_kept(loop, kept, tries):
    for name in "ab":
        _old_turn(name)
    document = _stored(loop)
    document["token_calibration"] = kept
    loop.valkey.store[KEY] = json.dumps(document)
    loop.script([reply("Answer c.")], window=LARGE)

    await loop.send("question c")

    assert len(loop.valkey.lock_calls) == tries
    # A call that reports no usage leaves what the conversation kept.
    assert _stored(loop)["token_calibration"] == kept


@pytest.mark.parametrize(
    "kept, ratio",
    [
        ({"model": "m", "ratio": 1.5}, 1.5),
        ({"model": "m", "ratio": 2}, 2.0),
        ({"model": "other", "ratio": 1.5}, None),
        ({"model": "m"}, None),
        ({"model": "m", "ratio": True}, None),
        ({"model": "m", "ratio": 0}, None),
        ({"model": "m", "ratio": -1.5}, None),
        ({"model": "m", "ratio": float("inf")}, None),
        ({"model": "m", "ratio": float("nan")}, None),
        ([1.5], None),
        (None, None),
    ],
)
def test_a_kept_calibration_counts_only_for_its_model_and_as_a_positive_number(kept, ratio):
    assert agent_loop._kept_calibration({"token_calibration": kept}, "m") == ratio
    assert agent_loop._kept_calibration({}, "m") is None


@pytest.mark.asyncio
async def test_a_stubbed_request_calibrates_and_anchors_nothing(loop):
    task_tracking.begin_turn(CONV, "question")
    state = chat_flow._new_state(CONV, None)
    state["llm_messages"] += [{"role": "user", "content": "question"}, *_call("a"), *_call("b")]
    llm = loop.script([(reply("Answer."), 2.0)], window=SMALL)
    keeper = agent_loop._ContextKeeper(llm)
    system = {"role": "system", "content": "system"}

    await keeper.chat(state, system, [], lambda m: llm.medium(m, tools=[], tool_choice="auto", max_tokens=4096))

    # The task in progress is over the hard limit and may not be compacted: the request
    # went out with its older result stubbed.
    assert _results(llm.requests[0]) == [_stub("a"), "whole"] and keeper.anchor is None
    # The provider counted the request that was sent, so the ratio is for that one.
    assert state["token_calibration"] == {"model": "", "ratio": pytest.approx(2.0, abs=0.001)}
    assert keeper.budget.calibration == state["token_calibration"]["ratio"]


@pytest.mark.asyncio
async def test_a_calibration_that_puts_the_floor_over_the_threshold_turns_compaction_off_once(loop, caplog):
    for name in "ab":
        _old_turn(name)
    # The system prompt and the tools are under the threshold of 3,432 by the estimate,
    # and over it for a provider that counts three times as much.
    llm = loop.script([(_thermal_call(100), 3.0), (_thermal_call(200), 3.1), (reply("Done."), 3.2)], window=SMALL)

    with caplog.at_level(logging.WARNING, logger="orchestrator.agent_loop"):
        await loop.send("question c")

    # The first request was compacted, the others not: one warning for the turn, although
    # each call's ratio makes a new budget.
    assert len(loop.valkey.lock_calls) == 1
    assert caplog.text.count("Context compaction is off: the system prompt and tools take") == 1
    assert len(llm.requests) == 3


# --- a refused request -----------------------------------------------------------


@pytest.mark.asyncio
async def test_a_refused_request_is_summarised_and_retried_once(loop):
    """The window is unknown, so nothing is compacted before the call."""
    for name in "abcd":
        _old_turn(name)
    llm = loop.script([TOO_LONG, reply("Answer e.")], window=None)

    response = await loop.send("question e")

    assert (response.status, response.message) == ("answer", "Answer e.")
    first, second = llm.requests
    assert _results(first) == ["whole"] * 4 and loop.valkey.statuses.count(CONDENSING) == 1
    assert len(llm.summaries) == 1
    assert SUMMARY in second[1]["content"] and _results(second) == ["whole"]
    assert_transcript_valid(second[1:])
    assert _stored(loop)["compaction"]["generation"] == 1


@pytest.mark.asyncio
async def test_a_refused_request_under_the_threshold_is_summarised_not_only_stubbed(loop):
    """Stubbing turn a's result would fit the budget, but the budget was wrong."""
    for name in "ab":
        _old_turn(name)
    llm = loop.script([TOO_LONG, reply("Answer c.")], window=LARGE)

    await loop.send("question c")

    first, second = llm.requests
    assert _results(first) == ["whole", "whole"] and loop.valkey.statuses.count(CONDENSING) == 1
    assert len(llm.summaries) == 1 and "question a" in llm.summaries[0]
    assert SUMMARY in second[1]["content"] and _results(second) == ["whole"]
    assert [status for status in loop.valkey.statuses if status in (CONDENSING, DECIDING)] == [
        DECIDING,
        CONDENSING,
        DECIDING,
    ]


@pytest.mark.asyncio
async def test_a_refused_request_with_nothing_closed_is_retried_with_stubs(loop):
    """The estimate was under the threshold; the provider's limit was lower."""
    steps = [_thermal_call(100), _thermal_call(200), _thermal_call(300), _thermal_call(400), TOO_LONG, reply("Done.")]
    llm = loop.script(steps, window=LARGE)

    response = await loop.send("Run SS316 at four temperatures")

    assert response.status == "completed"
    refused, retried = llm.requests[4:]
    assert _results(refused) == ["whole"] * 4
    assert _results(retried) == [_thermal_stub(100), "whole", "whole", "whole"]
    assert _results(_stored(loop)["llm_messages"]) == ["whole"] * 4


@pytest.mark.asyncio
async def test_a_refused_request_that_cannot_shrink_ends_the_turn_with_a_clear_error(loop):
    llm = loop.script([TOO_LONG], window=None)

    response = await loop.send("first question")

    assert (response.status, response.message) == ("error", agent_loop.CONTEXT_LIMIT_MESSAGE)
    assert "context window" in response.message
    # Sending the same request again would be refused again.
    assert len(llm.requests) == 1 and llm.summaries == []


@pytest.mark.asyncio
async def test_a_request_refused_twice_ends_the_turn_and_keeps_the_compaction(loop, caplog):
    for name in "abcd":
        _old_turn(name)
    llm = loop.script([TOO_LONG, TOO_LONG], window=None)

    with caplog.at_level(logging.WARNING, logger="orchestrator.agent_loop"):
        response = await loop.send("question e")

    assert (response.status, response.message) == ("error", agent_loop.CONTEXT_LIMIT_MESSAGE)
    assert f"Conversation {CONV} is over the context window: prompt is too long" in caplog.text
    assert len(llm.requests) == 2
    stored = _stored(loop)
    assert stored["compaction"]["generation"] == 1
    assert [message["content"] for message in stored["llm_messages"]][-2:] == ["answer d", "question e"]


@pytest.mark.asyncio
async def test_a_request_already_stubbed_is_not_sent_again_when_refused(loop):
    for name in "abcde":
        _old_turn(name)
    document = _stored(loop)
    document["pending_calls"] = [{"id": "open", "status": "needs_args"}]  # nothing may be compacted
    document["task_turn_ids"] = sorted({message["turn_id"] for message in document["llm_messages"]})
    loop.valkey.store[KEY] = json.dumps(document)
    llm = loop.script([TOO_LONG], window=LARGE)

    task_tracking.begin_turn(CONV, "question f")
    state = chat_flow._new_state(CONV, test_compaction_commit.conversation_store.get_conversation(CONV))
    state["llm_messages"].append({"role": "user", "content": "question f"})
    keeper = agent_loop._ContextKeeper(llm)

    with pytest.raises(LLMContextWindowError):
        await keeper.chat(
            state,
            {"role": "system", "content": "system"},
            [],
            lambda m: llm.medium(m, tools=[], tool_choice="auto", max_tokens=4096),
        )

    assert len(llm.requests) == 1 and _results(llm.requests[0]) == [
        _stub("a"),
        _stub("b"),
        _stub("c"),
        _stub("d"),
        "whole",
    ]


@pytest.mark.asyncio
async def test_another_provider_error_is_not_a_reason_to_condense(loop):
    for name in "abcd":
        _old_turn(name)
    error = LLMProviderError("gateway down", status_code=502, detail="bad gateway")
    llm = loop.script([error], window=None)

    response = await loop.send("question e")

    assert (response.status, response.message) == ("error", "Error processing request: gateway down")
    assert len(llm.requests) == 1 and (llm.summaries, loop.valkey.lock_calls) == ([], [])
