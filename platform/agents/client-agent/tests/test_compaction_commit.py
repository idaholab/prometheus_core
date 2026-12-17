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

"""Committing a compaction of a conversation that several turns can write at once.

One turn at a time builds a record (``compaction_lock``), on the stored document as it
is now (``merged_with_stored``), and writes it only while the stored record is still
the one it was built on (``commit_compaction``). See
``docs/design/context-compaction.md``, sections 7.2, 7.3 and 8.3.
"""

from __future__ import annotations

import copy
import json
import logging
from typing import Any, Dict, List, Optional

import pytest
from prometheus_api.llm_client import ChatResponse, Compactor, ContextBudget, LLMProviderError, ToolDefinition
from redis.exceptions import LockNotOwnedError
from test_agent_loop import assert_transcript_valid, tool_call

import conversation_store
from conversation_store import commit_compaction, compaction_lock, merged_with_stored, store_conversation
from orchestrator import agent_loop, chat_flow, runtime, task_tracking

CONV = "c1"
KEY = f"conversation:{CONV}"
SUMMARY = "## Goal\nScreen SS316."
SYSTEM = {"role": "system", "content": "You are an engineering assistant."}
# So small that stubs alone never fit: a compaction needs a summary, and only the
# newest exchange stays verbatim.
TIGHT = ContextBudget(window=200, reserve_output=0)
# Roomy enough that stubbing the older tool results is the whole compaction. Its tail
# of 8,000 tokens holds the newest tool result and not the one before it.
ROOMY = ContextBudget(window=40_000, reserve_output=0)


class _FakePipe:
    def __init__(self, store: Dict[str, str]):
        self._store = store
        self.queued: List[tuple] = []
        self.in_multi = False

    def get(self, key: str) -> Optional[str]:
        return self._store.get(key)

    def multi(self) -> None:
        self.in_multi = True

    def set(self, key: str, value: str) -> None:
        assert self.in_multi, "set() must be queued after multi()"
        self.queued.append((key, value))


class _FakeLock:
    """redis-py's ``Lock`` for one key: a token only its holder can release."""

    def __init__(self, client: "FakeValkey", name: str, timeout: float):
        self.client, self.name, self.timeout = client, name, timeout
        self.token: Optional[object] = None

    def acquire(self, blocking: bool = True) -> bool:
        assert blocking is False, "a turn must not wait for the compaction lock"
        if self.name in self.client.locks:
            return False
        self.token = object()
        self.client.locks[self.name] = self.token
        return True

    def release(self) -> None:
        if self.client.locks.get(self.name) is not self.token:
            raise LockNotOwnedError("Cannot release a lock that's no longer owned")
        del self.client.locks[self.name]


class FakeValkey:
    """Just enough of redis-py: ``get``, ``transaction(fn, key)`` with a WATCH retry,
    and ``lock``. ``before_exec`` runs once between a transaction's read and its
    write, as another writer would."""

    def __init__(self) -> None:
        self.store: Dict[str, str] = {}
        self.locks: Dict[str, object] = {}
        self.lock_calls: List[Dict[str, Any]] = []
        self.statuses: List[str] = []
        self.before_exec: Optional[Any] = None
        self.attempts = 0

    def get(self, key: str) -> Optional[str]:
        return self.store.get(key)

    def transaction(self, fn: Any, *keys: str) -> None:
        assert keys == (KEY,), "transaction() must WATCH the conversation key only"
        while True:
            self.attempts += 1
            watched = {key: self.store.get(key) for key in keys}
            pipe = _FakePipe(self.store)
            fn(pipe)
            interfere, self.before_exec = self.before_exec, None
            if interfere is not None:
                interfere()
            if any(self.store.get(key) != value for key, value in watched.items()):
                continue  # WatchError: redis-py runs the function again
            for key, value in pipe.queued:
                self.store[key] = value
            return

    def lock(self, name: str, **kwargs: Any) -> _FakeLock:
        self.lock_calls.append({"name": name, **kwargs})
        return _FakeLock(self, name, kwargs["timeout"])

    def document(self) -> Dict[str, Any]:
        return json.loads(self.store[KEY])


@pytest.fixture
def valkey(monkeypatch):
    fake = FakeValkey()
    monkeypatch.setattr(conversation_store, "_get_conversation_store_client", lambda: fake)
    monkeypatch.setattr(
        runtime, "store_status_update", lambda conv_id, message, **kwargs: fake.statuses.append(message)
    )
    task_tracking._turn.set(None)
    yield fake
    task_tracking._turn.set(None)


class Summariser:
    """Stands in for ``AsyncLLMClient``: every call is a summary call."""

    def __init__(self, text: str = SUMMARY, *, error: Optional[Exception] = None, during: Any = None):
        self.text, self.error, self.during = text, error, during
        self.requests: List[str] = []

    async def chat(self, messages: List[Dict[str, Any]], **kwargs: Any) -> ChatResponse:
        self.requests.append(messages[-1]["content"])
        if self.during is not None:
            await self.during()
        if self.error is not None:
            raise self.error
        return ChatResponse(text=self.text, model_alias="medium", provider_model=None, usage=None, raw=None)


def _call(name: str, tool: str = "analyze_thermal") -> List[Dict[str, Any]]:
    """A tool call and its result of about 4,000 tokens."""
    result = {"status": "succeeded", "summary": f"Run {name}: peak temperature 612 K\n" + "node data " * 1_600}
    return [
        {"role": "assistant", "content": None, "tool_calls": [tool_call(tool, {"run": name}, name)]},
        {"role": "tool", "tool_call_id": name, "content": json.dumps(result)},
    ]


def _stub(name: str) -> str:
    return f'[analyze_thermal] succeeded "Run {name}: peak temperature 612 K"'


def _begin(query: str) -> Dict[str, Any]:
    """A turn that has loaded the conversation and taken its request; nothing stored."""
    task_tracking.begin_turn(CONV, query)
    state = chat_flow._new_state(CONV, conversation_store.get_conversation(CONV))
    agent_loop.begin_user_turn(state, query)
    return state


def _run_turn(name: str, tool: str = "analyze_thermal") -> None:
    """One finished turn: a request, a tool call, an answer, then the store."""
    state = _begin(f"question {name}")
    state["llm_messages"] += [*_call(name, tool), {"role": "assistant", "content": f"answer {name}"}]
    store_conversation(CONV, state)


def _three_old_turns() -> None:
    for name in ("a", "b", "c"):
        _run_turn(name)


async def _compact(state: Dict[str, Any], llm: Summariser, budget: ContextBudget = TIGHT, **kwargs: Any) -> bool:
    compactor = Compactor(llm, model="medium", keep_last_exchange=True, describe_result=agent_loop.describe_result)
    return await agent_loop.compact_transcript(state, system=SYSTEM, compactor=compactor, budget=budget, **kwargs)


def _contents(messages: List[Dict[str, Any]]) -> List[Any]:
    return [m.get("content") for m in messages]


def _view(state: Dict[str, Any]) -> List[Dict[str, Any]]:
    return agent_loop.llm_view(state["llm_messages"], state.get("compaction"))[0]


# --- the lock -------------------------------------------------------------------


def test_the_lock_is_held_by_one_turn_and_never_waited_for(valkey, caplog):
    with caplog.at_level(logging.WARNING, logger="conversation_store"):
        with compaction_lock(CONV) as first:
            with compaction_lock(CONV) as second:
                assert (first, second) == (True, False)
            # The turn that did not get the lock does not try to release the holder's.
            assert valkey.locks
        assert valkey.locks == {}
    assert caplog.text == ""

    assert valkey.lock_calls[0] == {"name": "compaction-lock:c1", "timeout": 120, "thread_local": False}


def test_the_lock_key_is_not_listed_as_a_conversation(valkey):
    """The backend's Chat History scans ``conversation:*`` and parses every value."""
    with compaction_lock(CONV):
        (name,) = valkey.locks
    assert not name.startswith("conversation:")


def test_a_lock_that_expired_while_held_is_logged_not_raised(valkey, caplog):
    with caplog.at_level(logging.WARNING, logger="conversation_store"):
        with compaction_lock(CONV) as acquired:
            assert acquired
            valkey.locks.clear()  # the lease ran out

    assert "compaction lock of conversation c1 expired" in caplog.text


def test_the_lock_is_released_when_the_work_raises(valkey):
    with pytest.raises(RuntimeError):
        with compaction_lock(CONV):
            raise RuntimeError("summary call crashed")

    assert valkey.locks == {}


# --- reading without writing -----------------------------------------------------


def test_merged_with_stored_writes_nothing_and_sees_what_other_turns_stored(valkey):
    _run_turn("a")
    state = _begin("question b")
    turn_b = task_tracking.current_turn()
    # Another turn finishes after this one loaded.
    _run_turn("c")
    task_tracking._turn.set(turn_b)
    before = valkey.store[KEY]

    merged, stored = merged_with_stored(CONV, state)

    assert valkey.store[KEY] == before
    assert [m["role"] for m in stored["llm_messages"]] == ["user", "assistant", "tool", "assistant"] * 2
    # This turn started before turn c, so its block goes before c's.
    assert _contents(merged["llm_messages"])[3:6] == ["answer a", "question b", "question c"]
    # The turn's new message was tagged, so a later store of this turn agrees.
    assert state["llm_messages"][-1]["msg_id"] == merged["llm_messages"][4]["msg_id"]


def test_merged_with_stored_of_a_new_conversation_has_no_stored_side(valkey):
    state = _begin("first")

    merged, stored = merged_with_stored(CONV, state)

    assert stored is None and _contents(merged["llm_messages"]) == ["first"] and valkey.store == {}


# --- the commit ------------------------------------------------------------------


def _record(generation: int, covered_ids=(), summary: str = "s") -> Dict[str, Any]:
    return {"generation": generation, "based_on": generation - 1, "summary": summary, "covered_ids": list(covered_ids)}


def test_a_commit_writes_the_record_and_leaves_the_transcript_as_it_describes(valkey):
    _run_turn("a")
    _run_turn("b")
    before = valkey.document()
    ids = [m["msg_id"] for m in before["llm_messages"]]

    # ids[5] is an assistant message: a stub is only ever written into a tool result.
    assert commit_compaction(CONV, _record(1, ids[:4]), {ids[6]: _stub("b"), ids[5]: "never"})

    after = valkey.document()
    assert after["compaction"] == _record(1, ids[:4])
    assert [m["msg_id"] for m in after["llm_messages"]] == ids[4:]
    # A stub keeps its message's id and tags.
    assert after["llm_messages"][2] == {**before["llm_messages"][6], "content": _stub("b")}
    assert after["llm_messages"][1] == before["llm_messages"][5]
    # Nothing else changes: the commit takes no part in which turn owns the state.
    assert set(after) == set(before) | {"compaction"}
    for field in set(before) - {"compaction", "llm_messages"}:
        assert after[field] == before[field]


@pytest.mark.parametrize("stored_generation", [0, 2])
def test_a_commit_built_on_a_stale_record_writes_nothing(valkey, stored_generation):
    _run_turn("a")
    if stored_generation:
        document = valkey.document()
        document["compaction"] = _record(stored_generation)
        valkey.store[KEY] = json.dumps(document)
    before = valkey.store[KEY]
    covered = [valkey.document()["llm_messages"][0]["msg_id"]]

    # Built on generation 1, which is not what is stored.
    assert not commit_compaction(CONV, _record(2, covered))

    assert valkey.store[KEY] == before


def test_a_commit_for_a_conversation_that_is_not_stored_writes_nothing(valkey):
    assert not commit_compaction(CONV, _record(1))
    assert valkey.store == {}


def test_a_commit_that_loses_the_race_inside_its_transaction_writes_nothing(valkey):
    _run_turn("a")
    covered = [valkey.document()["llm_messages"][0]["msg_id"]]

    def another_turn_commits() -> None:
        document = valkey.document()
        document["compaction"] = _record(1, summary="theirs")
        valkey.store[KEY] = json.dumps(document)

    valkey.before_exec = another_turn_commits
    valkey.attempts = 0

    # The first attempt saw generation 0 and would have written; the retry sees 1.
    assert not commit_compaction(CONV, _record(1, covered, summary="mine"))

    assert valkey.attempts == 2
    assert valkey.document()["compaction"]["summary"] == "theirs"
    assert len(valkey.document()["llm_messages"]) == 4


def test_a_commit_retried_after_an_unrelated_write_still_commits(valkey):
    _run_turn("a")
    covered = [m["msg_id"] for m in valkey.document()["llm_messages"][:3]]

    def another_turn_stores() -> None:
        document = valkey.document()
        document["llm_messages"].append({"role": "user", "content": "late", "turn_id": "turn_x", "msg_id": "m_late"})
        valkey.store[KEY] = json.dumps(document)

    valkey.before_exec = another_turn_stores

    assert commit_compaction(CONV, _record(1, covered))

    assert _contents(valkey.document()["llm_messages"]) == ["answer a", "late"]


# --- compacting a conversation ---------------------------------------------------


@pytest.mark.asyncio
async def test_compacting_summarises_closed_turns_and_commits_before_the_turns_store(valkey):
    _three_old_turns()
    state = _begin("question d")
    llm = Summariser()
    tools = [ToolDefinition(name="analyze_thermal", description="Thermal analysis of a component. " * 20)]
    before = [SYSTEM, *_view(state)]

    assert await _compact(state, llm, tools=tools)

    document = valkey.document()
    record = document["compaction"]
    assert (record["generation"], record["based_on"], record["summary"]) == (1, 0, SUMMARY)
    # The estimates count the system prompt and the tool schemas of the next call.
    assert record["tokens_before"] == TIGHT.estimate(before, tools=tools) > TIGHT.estimate(before)
    assert record["model"] == "medium" and record["turn_id"] == task_tracking.current_turn_id()
    assert record["anchors"]["tools"] == ["analyze_thermal"] and record["created_at"] > 0
    assert record["tokens_after"] < record["tokens_before"]
    # Committed already, before this turn stored anything: its request is not there yet.
    assert _contents(document["llm_messages"]) == ["answer c"]
    assert len(record["covered_ids"]) == 11 and len(set(record["covered_ids"])) == 11
    # The turn carries on from the compacted transcript and the same record.
    assert state["compaction"] == record
    assert _contents(state["llm_messages"]) == ["answer c", "question d"]
    view = _view(state)
    assert [m["role"] for m in view] == ["user", "assistant", "user"] and SUMMARY in view[0]["content"]
    assert_transcript_valid(view)
    # The summariser read stubs, not the raw results, and not this turn's request.
    assert f"[tool] {_stub('a')}" in llm.requests[0]
    assert "node data" not in llm.requests[0] and "question d" not in llm.requests[0]
    assert valkey.locks == {}

    store_conversation(CONV, state)
    stored = valkey.document()
    assert stored["compaction"] == record
    assert _contents(stored["llm_messages"]) == ["answer c", "question d"]


@pytest.mark.asyncio
async def test_stubs_alone_are_committed_into_the_stored_messages(valkey):
    _three_old_turns()
    state = _begin("question d")
    llm = Summariser()

    assert await _compact(state, llm, ROOMY)

    assert llm.requests == []
    document = valkey.document()
    assert document["compaction"]["summary"] is None and document["compaction"]["covered_ids"] == []
    results = [m["content"] for m in document["llm_messages"] if m["role"] == "tool"]
    assert results[:2] == [_stub("a"), _stub("b")]
    assert "node data" in results[2]  # the newest result is in the tail
    assert len(document["llm_messages"]) == 12
    assert all("msg_id" in m and "turn_id" in m for m in document["llm_messages"])
    assert state["llm_messages"][:-1] == document["llm_messages"]
    # A record without a summary adds no summary message.
    assert len(_view(state)) == 13
    assert_transcript_valid(_view(state))


@pytest.mark.asyncio
async def test_a_forced_summary_is_made_even_when_stubs_would_fit(valkey):
    _three_old_turns()
    state = _begin("question d")
    llm = Summariser()

    assert await _compact(state, llm, ROOMY, force_summary=True)

    record = valkey.document()["compaction"]
    assert len(llm.requests) == 1 and record["summary"] == SUMMARY
    # The head of the roomy budget: turn a, and turn b up to its tool result.
    assert len(record["covered_ids"]) == 7


@pytest.mark.asyncio
async def test_the_next_compaction_builds_on_the_stored_record(valkey):
    _three_old_turns()
    await _compact(_begin("question d"), Summariser())
    document = valkey.document()
    document["compaction"]["retry_above"] = 9_000
    valkey.store[KEY] = json.dumps(document)
    for name in ("e", "f", "g"):
        _run_turn(name, tool="generate_mesh")
    state = _begin("question h")
    llm = Summariser("## Goal\nScreen SS316 and SS347.")

    assert await _compact(state, llm)

    record = valkey.document()["compaction"]
    # The stored record had not got under the threshold; this one has, and leaves no mark.
    assert (record["generation"], record["based_on"], record["retry_above"]) == (2, 1, None)
    assert f"<previous-summary>\n{SUMMARY}\n</previous-summary>" in llm.requests[0]
    # The stored task list names turn g, which has ended: it is summarised like the rest.
    assert "question g" in llm.requests[0]
    # Only this generation's messages are listed; the first generation's are gone.
    assert len(record["covered_ids"]) == 12
    # The anchors of the first generation are kept beside the new ones.
    assert sorted(record["anchors"]["tools"]) == ["analyze_thermal", "generate_mesh"]
    view = _view(state)
    assert [m["role"] for m in view] == ["user", "assistant", "user"]
    assert "SS347" in view[0]["content"] and SUMMARY not in view[0]["content"]


@pytest.mark.asyncio
async def test_a_turn_whose_copy_is_stale_compacts_what_is_stored_now(valkey):
    stale = await _stale_turn(valkey, later_turns=("f", "g", "h"))
    llm = Summariser("## Goal\nsecond compaction")

    assert await _compact(stale, llm)

    record = valkey.document()["compaction"]
    assert (record["generation"], record["based_on"]) == (2, 1)
    # It updated the stored summary, and summarised none of what that already covered.
    assert "<previous-summary>\n## Goal\nfirst compaction" in llm.requests[0]
    assert "question a" not in llm.requests[0] and "question f" in llm.requests[0]
    # Its own request is neither summarised nor lost. It comes last, where the next
    # LLM call needs it, although turns f, g and h started after this one.
    assert "question d" not in llm.requests[0]
    assert _contents(stale["llm_messages"]) == ["answer h", "question d"]
    assert [m["role"] for m in _view(stale)] == ["user", "assistant", "user"]
    assert_transcript_valid(_view(stale))

    # Storage keeps the turns in the order they started.
    store_conversation(CONV, stale)
    assert _contents(valkey.document()["llm_messages"]) == ["question d", "answer h"]


@pytest.mark.asyncio
async def test_a_turn_takes_over_what_other_turns_stored_since_it_loaded(valkey):
    _three_old_turns()
    state = _begin("question d")
    turn_d = task_tracking.current_turn()
    # Another turn finishes after this one loaded. Nobody has compacted yet.
    _run_turn("f")
    task_tracking._turn.set(turn_d)
    assert len(state["llm_messages"]) == 13

    assert await _compact(state, Summariser())

    # Turn f's answer is the last answer, so it stays, in this turn's copy too.
    assert _contents(state["llm_messages"]) == ["answer f", "question d"]
    assert _contents(valkey.document()["llm_messages"]) == ["answer f"]
    assert_transcript_valid(_view(state))


async def _stale_turn(valkey, later_turns=()) -> Dict[str, Any]:
    """A turn that loaded three old turns before another turn compacted them."""
    _three_old_turns()
    stale = _begin("question d")
    turn_d = task_tracking.current_turn()
    await _compact(_begin("question e"), Summariser("## Goal\nfirst compaction"))
    for name in later_turns:
        _run_turn(name)
    task_tracking._turn.set(turn_d)
    assert stale["compaction"] is None and len(stale["llm_messages"]) == 13
    return stale


@pytest.mark.asyncio
async def test_a_stale_turn_with_nothing_left_to_compact_takes_the_stored_record(valkey):
    stale = await _stale_turn(valkey)
    before = valkey.store[KEY]
    llm = Summariser()

    # Its transcript changed, although it committed nothing and made no call.
    assert await _compact(stale, llm)

    assert llm.requests == [] and valkey.store[KEY] == before
    assert stale["compaction"] == valkey.document()["compaction"]
    assert _contents(stale["llm_messages"]) == ["answer c", "question d"]
    assert "first compaction" in _view(stale)[0]["content"]
    assert_transcript_valid(_view(stale))


@pytest.mark.asyncio
async def test_a_stale_turn_whose_summary_fails_still_takes_the_stored_record(valkey):
    stale = await _stale_turn(valkey, later_turns=("f", "g", "h"))
    before = valkey.store[KEY]
    llm = Summariser("")

    assert await _compact(stale, llm)

    assert len(llm.requests) == 1 and valkey.store[KEY] == before
    assert stale["compaction"]["generation"] == 1 and len(stale["llm_messages"]) == 14
    assert _contents(stale["llm_messages"])[-2:] == ["answer h", "question d"]


@pytest.mark.asyncio
async def test_a_stale_turn_that_loses_the_commit_still_takes_the_record_it_built_on(valkey):
    stale = await _stale_turn(valkey, later_turns=("f", "g", "h"))
    turn_d = task_tracking.current_turn()

    async def another_turn_compacts_first() -> None:
        valkey.locks.clear()  # the lease ran out
        assert await _compact(_begin("question i"), Summariser("## Goal\nsecond compaction"))
        task_tracking._turn.set(turn_d)

    assert await _compact(stale, Summariser("## Goal\ndiscarded", during=another_turn_compacts_first))

    assert valkey.document()["compaction"]["summary"] == "## Goal\nsecond compaction"
    # Generation 1 is what it merged with; its next store takes generation 2.
    assert stale["compaction"]["generation"] == 1 and len(stale["llm_messages"]) == 14
    store_conversation(CONV, stale)
    assert valkey.document()["compaction"]["generation"] == 2
    assert _contents(valkey.document()["llm_messages"]) == ["question d", "answer h"]


@pytest.mark.asyncio
async def test_a_turn_that_does_not_get_the_lock_compacts_nothing(valkey, caplog):
    _three_old_turns()
    state = _begin("question d")
    before = (copy.deepcopy(state), valkey.store[KEY])
    llm = Summariser()

    with caplog.at_level(logging.INFO, logger="orchestrator.agent_loop"):
        with compaction_lock(CONV):
            assert not await _compact(state, llm)

    assert "is being compacted by another turn" in caplog.text
    assert llm.requests == [] and (state, valkey.store[KEY]) == before


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "llm, logged",
    [
        (Summariser(""), "failed: The summary call returned no text"),
        (
            Summariser(error=LLMProviderError("gateway down", status_code=502, detail="bad gateway")),
            "failed: gateway down",
        ),
    ],
    ids=["rejected-summary", "provider-error"],
)
async def test_a_failed_compaction_changes_nothing_and_frees_the_lock(valkey, caplog, llm, logged):
    _three_old_turns()
    state = _begin("question d")
    before = (_contents(state["llm_messages"]), valkey.store[KEY])

    with caplog.at_level(logging.WARNING, logger="orchestrator.agent_loop"):
        assert not await _compact(state, llm)

    assert logged in caplog.text and len(llm.requests) == 1
    assert (_contents(state["llm_messages"]), valkey.store[KEY]) == before and state["compaction"] is None
    assert valkey.locks == {}


@pytest.mark.asyncio
async def test_nothing_closed_to_compact_makes_no_call_and_no_noise(valkey, caplog):
    paused = _begin("question a")
    paused["llm_messages"] += _call("a")
    store_conversation(CONV, paused)
    # The same task resumes under a new turn. Its first turn's messages are before
    # the tail, but they belong to the task in progress.
    task_tracking.begin_turn(CONV, "resume")
    state = chat_flow._new_state(CONV, conversation_store.get_conversation(CONV))
    agent_loop.join_task(state)
    state["llm_messages"] += [{"role": "user", "content": "use the finer mesh"}, *_call("b")]
    llm = Summariser()

    with caplog.at_level(logging.INFO, logger="orchestrator.agent_loop"):
        assert not await _compact(state, llm)

    assert llm.requests == [] and caplog.text == "" and valkey.locks == {}


@pytest.mark.asyncio
async def test_a_conversation_that_is_no_longer_stored_is_not_compacted(valkey):
    """Storage was flushed after this turn loaded: there is no document to commit to,
    so the summary call would be wasted."""
    _three_old_turns()
    state = _begin("question d")
    valkey.store.clear()
    llm = Summariser()

    assert not await _compact(state, llm)

    assert llm.requests == [] and valkey.store == {} and len(state["llm_messages"]) == 13


@pytest.mark.asyncio
async def test_outside_a_turn_nothing_is_compacted(valkey):
    """Without a turn nothing marks the request's own messages as its own."""
    _three_old_turns()
    state = _begin("question d")
    task_tracking._turn.set(None)
    before = (copy.deepcopy(state), valkey.store[KEY])
    llm = Summariser()

    assert not await _compact(state, llm)

    assert llm.requests == [] and valkey.lock_calls == [] and (state, valkey.store[KEY]) == before


@pytest.mark.asyncio
async def test_a_call_that_never_got_a_result_is_covered_once(valkey):
    """``llm_view`` makes up a result for a superseded call and names it by its
    assistant message's id, so that id comes up twice in what the record covers."""
    superseded = _begin("question s")
    lost_call = tool_call("analyze_thermal", {"run": "s"}, "s")
    superseded["llm_messages"].append({"role": "assistant", "content": None, "tool_calls": [lost_call]})
    store_conversation(CONV, superseded)
    _three_old_turns()
    state = _begin("question d")

    assert await _compact(state, Summariser())

    covered = valkey.document()["compaction"]["covered_ids"]
    assert len(covered) == 13 and len(set(covered)) == 13
    assert_transcript_valid(_view(state))


@pytest.mark.asyncio
async def test_stubs_after_a_summary_keep_the_summary_and_its_model(valkey):
    _three_old_turns()
    await _compact(_begin("question d"), Summariser())
    for name in ("e", "f", "g"):
        _run_turn(name)
    state = _begin("question h")
    llm = Summariser()

    assert await _compact(state, llm, ROOMY)

    record = valkey.document()["compaction"]
    assert llm.requests == []
    assert (record["generation"], record["based_on"], record["covered_ids"]) == (2, 1, [])
    assert (record["summary"], record["model"]) == (SUMMARY, "medium")
    results = [m["content"] for m in state["llm_messages"] if m["role"] == "tool"]
    assert results[:2] == [_stub("e"), _stub("f")] and "node data" in results[2]
    assert SUMMARY in _view(state)[0]["content"]
    assert_transcript_valid(_view(state))


@pytest.mark.asyncio
async def test_a_task_paused_in_storage_is_left_alone_by_a_turn_that_never_saw_the_pause(valkey):
    """Turn p starts, turn t starts and finishes, turn q starts, and only then p pauses.
    Turn q's copy knows nothing of the pause; the stored document does."""
    _three_old_turns()
    paused = _begin("question p")
    turn_p = task_tracking.current_turn()
    _run_turn("t")
    running = _begin("question q")
    turn_q = task_tracking.current_turn()
    task_tracking._turn.set(turn_p)
    open_call = tool_call("analyze_thermal", {"material_id": "SS316"}, "open")
    paused["llm_messages"].append({"role": "assistant", "content": None, "tool_calls": [open_call]})
    paused["pending_calls"] = [{"id": "open", "status": "needs_args"}]
    store_conversation(CONV, paused)
    task_tracking._turn.set(turn_q)
    assert running["pending_calls"] == [] and running["task_turn_ids"] == [turn_q.turn_id]
    llm = Summariser()

    assert await _compact(running, llm)

    # Turn p's block sits before the tail, between closed turns that were summarised.
    assert "question c" in llm.requests[0] and "question t" in llm.requests[0]
    assert "question p" not in llm.requests[0]
    document = valkey.document()
    assert [(m["role"], m["turn_id"] == turn_p.turn_id) for m in document["llm_messages"]] == [
        ("user", True),
        ("assistant", True),
        ("assistant", False),
    ]
    # The form is still open, and its call is still there for the result to follow.
    assert document["pending_calls"] == [{"id": "open", "status": "needs_args"}]
    assert_transcript_valid(agent_loop.llm_view(document["llm_messages"], document["compaction"])[0])


@pytest.mark.asyncio
async def test_two_turns_compacting_at_once_leave_one_record_and_lose_no_message(valkey, caplog):
    """The lease of the first turn's lock runs out during its summary call, so a second
    turn compacts too. One record is committed; the other is discarded."""
    _three_old_turns()
    first = _begin("question d")
    first_turn = task_tracking.current_turn()
    second = _begin("question e")
    second_turn = task_tracking.current_turn()
    second_llm = Summariser("## Goal\nsecond turn's summary")
    outcome: Dict[str, bool] = {}

    async def lease_runs_out_and_the_second_turn_compacts() -> None:
        valkey.locks.clear()
        task_tracking._turn.set(second_turn)
        outcome["second"] = await _compact(second, second_llm)
        task_tracking._turn.set(first_turn)

    task_tracking._turn.set(first_turn)
    first_llm = Summariser("## Goal\nfirst turn's summary", during=lease_runs_out_and_the_second_turn_compacts)

    with caplog.at_level(logging.WARNING):
        outcome["first"] = await _compact(first, first_llm)

    # The second turn committed first; the first turn's record was built on generation 0.
    assert outcome == {"second": True, "first": False}
    assert "was discarded: another turn compacted it first" in caplog.text
    assert first["compaction"] is None and len(first["llm_messages"]) == 13
    record = valkey.document()["compaction"]
    assert (record["generation"], record["summary"]) == (1, "## Goal\nsecond turn's summary")
    assert valkey.locks == {}

    # Both turns store. Each keeps the committed record, and each keeps its own request.
    task_tracking._turn.set(first_turn)
    store_conversation(CONV, first)
    task_tracking._turn.set(second_turn)
    store_conversation(CONV, second)

    document = valkey.document()
    assert document["compaction"] == record
    assert _contents(document["llm_messages"]) == ["answer c", "question d", "question e"]
    assert_transcript_valid(agent_loop.llm_view(document["llm_messages"], document["compaction"])[0])
    # The turn that lost still sees a valid transcript of its own.
    assert_transcript_valid(_view(first))


@pytest.mark.asyncio
async def test_a_running_turns_messages_survive_another_turns_compaction(valkey):
    _three_old_turns()
    running = _begin("question d")
    running_turn = task_tracking.current_turn()
    running["llm_messages"] += _call("d")
    # Another turn compacts while this one runs; nothing of this one is stored yet.
    assert await _compact(_begin("question e"), Summariser())
    covered = set(valkey.document()["compaction"]["covered_ids"])

    task_tracking._turn.set(running_turn)
    running["llm_messages"].append({"role": "assistant", "content": "answer d"})
    store_conversation(CONV, running)

    document = valkey.document()
    assert document["compaction"]["generation"] == 1
    assert [m["role"] for m in document["llm_messages"]] == ["assistant", "user", "assistant", "tool", "assistant"]
    assert _contents(document["llm_messages"])[0] == "answer c"
    assert not covered & {m["msg_id"] for m in document["llm_messages"]}
    assert_transcript_valid(agent_loop.llm_view(document["llm_messages"], document["compaction"])[0])
