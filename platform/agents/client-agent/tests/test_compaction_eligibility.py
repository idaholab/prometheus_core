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

"""Which messages a compaction may summarise, and what a stub keeps of a tool result.

The task in progress is never summarised: the turn that took the user's request and
every turn that resumed it (``state["task_turn_ids"]``), plus any open call. See
``docs/design/context-compaction.md``, sections 7.3 and 8.
"""

from __future__ import annotations

import copy
import json
from typing import Any, Dict, List

import pytest
from prometheus_api.llm_client import Compactor, ContextBudget, stub_tool_results
import test_agent_loop
from test_agent_loop import CONV, WORKFLOW_ID, _install_workflow, reply, tool_call

import conversation_store
from orchestrator import agent_loop, chat_flow, task_tracking
from orchestrator.models import ConversationRequest


# The loop tests' harness: a scripted model, fake skills and an in-memory conversation store.
harness = test_agent_loop.harness


@pytest.fixture
def turns(harness, monkeypatch):
    """Run each request under a turn of its own and tag what it stores, as the service does."""
    started: List[str] = []
    save = chat_flow.store_conversation

    def tagging_store(conv_id: str, state: Dict[str, Any]) -> None:
        turn = task_tracking.current_turn()
        for message in state["llm_messages"]:
            message.setdefault("turn_id", turn.turn_id)
            message.setdefault("turn_started_at", turn.started_at)
            if message["turn_id"] == turn.turn_id:
                message.setdefault("msg_id", conversation_store.new_message_id())
        save(conv_id, state)

    monkeypatch.setattr(chat_flow, "store_conversation", tagging_store)

    async def send(**kwargs: Any):
        task_tracking.begin_turn(CONV, kwargs.get("query") or "request")
        started.append(task_tracking.current_turn_id())
        return await chat_flow.chat(ConversationRequest(conversation_id=CONV, **kwargs))

    yield send, started
    task_tracking._turn.set(None)


def _eligible_contents(state: Dict[str, Any]) -> List[Any]:
    """The contents of the stored messages a compaction may summarise now."""
    view, sources = agent_loop.llm_view(state["llm_messages"], state.get("compaction"))
    eligible = agent_loop.may_summarise(sources, state)
    return [message.get("content") for index, message in enumerate(view) if eligible(index, message)]


@pytest.mark.asyncio
async def test_a_new_request_closes_the_previous_task(harness, turns) -> None:
    send, started = turns
    harness.script([reply("First answer."), reply("Second answer.")])

    await send(query="First question")
    assert harness.store[CONV]["task_turn_ids"] == [started[0]]
    # The turn has ended, but its task is the newest: nothing asked for a new one yet.
    assert _eligible_contents(harness.store[CONV]) == []

    await send(query="Second question")
    stored = harness.store[CONV]
    assert stored["task_turn_ids"] == [started[1]]
    assert _eligible_contents(stored) == ["First question", "First answer."]


@pytest.mark.asyncio
async def test_a_task_paused_for_a_form_is_not_summarised_while_it_resumes(harness, turns) -> None:
    send, started = turns
    harness.results.update(analyze_thermal=lambda params: {"result": {"answer": "OK at 550 C."}})
    harness.script(
        [
            reply("Hello."),
            reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")]),
            reply("OK at 550 C."),
        ]
    )
    await send(query="Hi")
    assert (await send(query="Analyze SS316")).status == "needs_info"

    paused = harness.store[CONV]
    assert paused["task_turn_ids"] == [started[1]]
    assert _eligible_contents(paused) == ["Hi", "Hello."]

    assert (await send(followup_answers={"temperature_c": "550"})).status == "completed"

    resumed = harness.store[CONV]
    # The resume ran under a new turn id; both turns are the task in progress.
    assert resumed["task_turn_ids"] == [started[1], started[2]]
    assert _eligible_contents(resumed) == ["Hi", "Hello."]
    task_tracking._turn.set(None)
    # Without the list, the paused turn's request and call would look like a finished turn.
    assert "Analyze SS316" in _eligible_contents({**resumed, "task_turn_ids": []})


@pytest.mark.parametrize(
    "resume",
    [{"plan_approved": True}, {"plan_rejected": True}, {"query": "Use the short form instead"}],
    ids=["approved", "rejected", "free-text"],
)
@pytest.mark.asyncio
async def test_every_kind_of_resume_joins_the_paused_task(harness, turns, resume) -> None:
    send, started = turns
    harness.results.update(review_document=lambda params: {"result": {"answer": "Reviewed."}})
    harness.script(
        [reply(calls=[tool_call("review_document", {"title": "SAR"}, "c1")]), reply("Done.")][
            : 1 if "plan_rejected" in resume else 2
        ]
    )
    assert (await send(query="Review the SAR")).status == "plan_ready"

    await send(**resume)

    stored = harness.store[CONV]
    assert stored["task_turn_ids"] == started
    assert _eligible_contents(stored) == []


@pytest.mark.asyncio
async def test_an_open_call_is_never_summarised_even_outside_the_task(harness, turns) -> None:
    send, started = turns
    harness.script([reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")])])
    assert (await send(query="Analyze SS316")).status == "needs_info"
    task_tracking._turn.set(None)
    paused = harness.store[CONV]

    # As another turn's merged copy can see it: the task list is that turn's own.
    # Neither the open call nor the result llm_view makes up for it may be summarised.
    view, sources = agent_loop.llm_view(paused["llm_messages"])
    assert [m["role"] for m in view] == ["user", "assistant", "tool"]
    assert sources[1] == sources[2]
    assert _eligible_contents({**paused, "task_turn_ids": []}) == ["Analyze SS316"]
    # Once the call is closed, the whole turn is an ordinary finished one.
    assert len(_eligible_contents({**paused, "task_turn_ids": [], "pending_calls": []})) == 3


@pytest.mark.asyncio
async def test_a_pause_in_storage_vetoes_what_the_turns_own_state_allows(harness, turns) -> None:
    send, started = turns
    harness.script([reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")])])
    await send(query="Analyze SS316")
    task_tracking._turn.set(None)
    stored = harness.store[CONV]
    view, sources = agent_loop.llm_view(stored["llm_messages"])
    # A turn that loaded the conversation before the pause knows nothing of it.
    stale = {"task_turn_ids": [], "pending_calls": []}

    assert any(agent_loop.may_summarise(sources, stale)(index, m) for index, m in enumerate(view))
    # The paused task's request too, not only its open call.
    assert not any(agent_loop.may_summarise(sources, stale, stored)(index, m) for index, m in enumerate(view))


def test_a_pause_stored_before_task_lists_existed_still_keeps_its_open_call() -> None:
    task_tracking._turn.set(None)
    call = tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")
    messages = [
        {"role": "user", "content": "Analyze SS316", "turn_id": "turn_p", "msg_id": "m_1"},
        {"role": "assistant", "content": None, "tool_calls": [call], "turn_id": "turn_p", "msg_id": "m_2"},
    ]
    # Paused by a client-agent from before this field: pending calls, but no task list.
    stored = {"llm_messages": messages, "pending_calls": [{"id": "c1", "status": "needs_args"}]}
    view, sources = agent_loop.llm_view(messages)

    eligible = agent_loop.may_summarise(sources, {}, stored)

    assert [eligible(index, message) for index, message in enumerate(view)] == [True, False, False]


@pytest.mark.asyncio
async def test_a_task_that_ended_in_storage_does_not_hold_back_the_next_turn(harness, turns) -> None:
    send, started = turns
    harness.script([reply("First answer.")])
    await send(query="First question")
    stored = harness.store[CONV]
    assert stored["task_turn_ids"] == [started[0]] and stored["pending_calls"] == []
    # The next turn has loaded the conversation and begun. Nothing of it is stored yet,
    # so the stored task list still names the first turn.
    task_tracking.begin_turn(CONV, "Second question")
    state = copy.deepcopy(stored)
    agent_loop.begin_user_turn(state, "Second question")
    view, sources = agent_loop.llm_view(state["llm_messages"])

    eligible = agent_loop.may_summarise(sources, state, stored)

    # Otherwise a large finished turn could not be compacted during the turn after it.
    closed = [message["content"] for index, message in enumerate(view) if eligible(index, message)]
    assert closed == ["First question", "First answer."]


@pytest.mark.asyncio
async def test_a_superseded_call_does_not_block_compaction(harness, turns) -> None:
    send, started = turns
    harness.script(
        [
            reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")]),
            reply("Never mind then."),
            reply("Sure."),
        ]
    )
    await send(query="Analyze SS316")
    await send(query="Never mind")  # supersedes the call that waited for a temperature
    await send(query="Something else")

    stored = harness.store[CONV]
    view, sources = agent_loop.llm_view(stored["llm_messages"])
    eligible = agent_loop.may_summarise(sources, stored)
    closed = [message for index, message in enumerate(view) if eligible(index, message)]

    assert [m["role"] for m in closed] == ["user", "assistant", "tool", "assistant"]
    assert json.loads(closed[2]["content"])["status"] == "not_executed"


@pytest.mark.asyncio
async def test_a_catalog_started_workflow_that_pauses_is_not_summarised(harness, turns, monkeypatch) -> None:
    send, started = turns
    _install_workflow(monkeypatch)
    harness.script([reply("Hello."), reply("Screening passed.")])
    await send(query="Hi")

    # What POST /workflows/{id}/start sends, under the turn that endpoint begins.
    assert (await send(query="Start workflow", workflow_id=WORKFLOW_ID, selection_source="catalog")).status == (
        "needs_info"
    )
    paused = harness.store[CONV]
    assert paused["task_turn_ids"] == [started[1]]
    assert _eligible_contents(paused) == ["Hi", "Hello."]

    assert (await send(followup_answers={"material_id": "SS316"})).status == "completed"
    assert harness.store[CONV]["task_turn_ids"] == [started[1], started[2]]
    assert _eligible_contents(harness.store[CONV]) == ["Hi", "Hello."]


@pytest.mark.asyncio
async def test_messages_without_an_id_and_the_summary_are_never_eligible() -> None:
    record = {"generation": 1, "based_on": 0, "summary": "## Goal\nx", "covered_ids": []}
    messages = [
        {"role": "user", "content": "legacy question", "turn_id": "legacy"},
        {"role": "user", "content": "old question", "turn_id": "turn_old", "msg_id": "m_1"},
    ]

    assert _eligible_contents({"llm_messages": messages, "compaction": record}) == ["old question"]


def test_join_task_outside_a_turn_adds_nothing() -> None:
    task_tracking._turn.set(None)
    state: Dict[str, Any] = {}

    agent_loop.join_task(state)

    assert state == {"task_turn_ids": []}


def test_join_task_lists_a_turn_once() -> None:
    task_tracking.begin_turn(CONV, "request")
    try:
        state: Dict[str, Any] = {"task_turn_ids": ["turn_earlier"]}

        agent_loop.join_task(state)
        agent_loop.join_task(state)

        assert state["task_turn_ids"] == ["turn_earlier", task_tracking.current_turn_id()]
    finally:
        task_tracking._turn.set(None)


def test_the_current_turn_is_never_summarised_whatever_the_states_list() -> None:
    """A background turn that compacts merges into a document a newer turn owns, whose
    task list does not name it."""
    task_tracking.begin_turn(CONV, "request")
    try:
        mine = task_tracking.current_turn_id()
        messages = [
            {"role": "user", "content": "old question", "turn_id": "turn_old", "msg_id": "m_1"},
            {"role": "user", "content": "my question", "turn_id": mine, "msg_id": "m_2"},
        ]

        assert _eligible_contents({"llm_messages": messages, "task_turn_ids": ["turn_newer"]}) == ["old question"]
    finally:
        task_tracking._turn.set(None)


@pytest.mark.asyncio
async def test_the_compactor_keeps_the_task_in_progress_out_of_the_head(harness, turns) -> None:
    send, started = turns
    harness.results.update(analyze_thermal=lambda params: {"result": {"answer": "OK at 550 C."}})
    harness.script(
        [
            reply(calls=[tool_call("analyze_thermal", {"material_id": "SS304", "temperature_c": 500}, "c0")]),
            reply("SS304 is fine."),
            reply(calls=[tool_call("analyze_thermal", {"material_id": "SS316"}, "c1")]),
        ]
    )
    await send(query="Analyze SS304 at 500 C")
    await send(query="Analyze SS316")
    stored = harness.store[CONV]
    view, sources = agent_loop.llm_view(stored["llm_messages"])
    compactor = Compactor(None, model="medium", keep_last_exchange=True, describe_result=agent_loop.describe_result)

    # A window this small keeps only the newest exchange verbatim.
    budget = ContextBudget(window=100, reserve_output=0)

    head = compactor.head_groups(view, budget, agent_loop.may_summarise(sources, stored))

    # The finished first task; the last plain answer stays with the tail.
    assert [[view[index]["role"] for index in group] for group in head] == [["user"], ["assistant", "tool"]]
    stubs = stub_tool_results(view, head, describe_result=agent_loop.describe_result)
    assert stubs == {2: '[analyze_thermal] succeeded "OK at 550 C."'}


@pytest.mark.parametrize(
    "payload, stub",
    [
        (
            {
                "status": "succeeded",
                "artifacts": [
                    {"artifact_id": "a1b2", "name": "t.e", "mime_type": "application/x-exodus"},
                    {"artifact_id": "c3d4", "name": "t.png", "mime_type": None},
                    {"name": "no id"},
                ],
                "summary": "Peak temperature 612 K\nat node 44.",
                "result": "{...}",
            },
            'succeeded → artifacts a1b2 (application/x-exodus), c3d4 (unknown type) "Peak temperature 612 K"',
        ),
        ({"status": "succeeded", "result": "{}"}, "succeeded"),
        (
            {"status": "succeeded", "summary": "Done.", "inputs": {"temperature_c": 550}, "input_sources": {}},
            'succeeded "Done." (inputs added after the call: {"temperature_c": 550})',
        ),
        (
            {"status": "failed", "error": "solver diverged at step 412\ntraceback"},
            "FAILED: solver diverged at step 412",
        ),
        (
            {"status": "failed", "step_statuses": {"s1": "failed"}, "errors": ["s1: no mesh", "s2: skipped"]},
            "FAILED: s1: no mesh; s2: skipped",
        ),
        ({"status": "failed", "errors": [], "summary": "Step s1 failed."}, "FAILED: Step s1 failed."),
        ({"status": "failed"}, "FAILED: no error message"),
        (
            {"status": "rejected", "message": "The user rejected this call."},
            "REJECTED by the user, not run; do not retry without asking",
        ),
        (
            {"status": "not_executed", "message": "Not executed: the user replied instead: never mind"},
            "not executed: Not executed: the user replied instead: never mind",
        ),
        ({"status": "not_executed"}, "not executed: superseded"),
        ({"status": "answered", "reply": "Option B"}, "the user answered: Option B"),
        ({"status": "answered", "answers": {"temperature_c": 550}}, 'the user answered: {"temperature_c": 550}'),
        ({"summary": "No status at all."}, 'done "No status at all."'),
    ],
)
def test_a_stub_keeps_the_status_the_artifacts_and_the_first_line(payload, stub) -> None:
    message = {"role": "tool", "tool_call_id": "c1", "content": json.dumps(payload)}

    assert agent_loop.describe_result("analyze_thermal", message) == stub


@pytest.mark.parametrize(
    "content, stub",
    [("plain text\nsecond line", "plain text"), ("[1, 2]", "[1, 2]"), (None, ""), ("{broken", "{broken")],
)
def test_a_result_that_is_not_one_of_ours_keeps_its_first_line(content, stub) -> None:
    assert agent_loop.describe_result("tool", {"role": "tool", "content": content}) == stub


def test_a_long_error_line_is_cut() -> None:
    message = {"role": "tool", "content": json.dumps({"status": "failed", "error": "x" * 5_000})}

    stub = agent_loop.describe_result("tool", message)

    assert len(stub) < 260 and stub.startswith("FAILED: xxx") and "truncated 4800 chars" in stub
