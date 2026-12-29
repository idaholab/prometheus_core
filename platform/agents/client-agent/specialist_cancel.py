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

"""
Cancel the specialist tasks of a turn that its caller cancelled.

A specialist's task runs on when its caller goes away, so that a restart or a lost
connection loses no work. Only a ``CancelTask`` on the turn itself ends the tasks the
turn started (``OrchestratorAgent.on_cancel``).

A stream names its task in its first event. A blocking ``SendMessage`` names it only when
it is over, so that task is looked up by the ``messageId`` that started it.
"""

import asyncio
from contextvars import ContextVar
from dataclasses import dataclass
import logging
import time
from typing import Any, Dict, List, Optional

import httpx

logger = logging.getLogger(__name__)

# Less than the 10 s the SDK gives on_cancel(), so that a slow agent is logged here.
CANCEL_BUDGET_SECONDS = 8.0
_LOOKUP_INTERVAL_SECONDS = 0.3
# A send that failed may still have reached the agent, which then stores its task shortly.
_FAILED_CALL_LOOKUP_SECONDS = 1.0
_LIST_PAGE_SIZE = 100  # the most A2A allows
_ENDED_STATES = frozenset({"TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_CANCELED", "TASK_STATE_REJECTED"})
_PAUSED_STATES = frozenset({"TASK_STATE_INPUT_REQUIRED", "TASK_STATE_AUTH_REQUIRED"})


@dataclass(eq=False)
class OpenCall:
    """A specialist call whose task may still be running."""

    endpoint: str
    headers: Dict[str, str]
    message_id: str
    context_id: Optional[str]
    task_id: Optional[str] = None
    # Answers a paused task, which reads as paused until the agent takes the answer up.
    resumes: bool = False
    # Whether the turn still waits for the reply.
    in_flight: bool = True

    def set_task_id(self, task_id: str) -> None:
        self.task_id = task_id


class TurnCalls(List[OpenCall]):
    """A turn's open calls. Once ``cancelling``, the turn waits at each until it is stopped."""

    cancelling = False


_open_calls: ContextVar[Optional[TurnCalls]] = ContextVar("open_specialist_calls", default=None)


def track_calls() -> TurnCalls:
    """Start a turn in this context. The returned list holds its open calls."""
    calls = TurnCalls()
    _open_calls.set(calls)
    return calls


async def hold_while_cancelling() -> None:
    """Keep a turn that is being cancelled from going on, as if a call had just failed."""
    calls = _open_calls.get()
    if calls is not None and calls.cancelling:
        await asyncio.Future()


async def open_call(call: OpenCall) -> None:
    """List *call* with its turn until ``close_call``. A call that raises stays listed:
    a dropped stream or a timeout ends the call, not the task."""
    await hold_while_cancelling()
    calls = _open_calls.get()
    if calls is not None:
        calls.append(call)


async def close_call(call: OpenCall, task: Any) -> None:
    """Drop *call* if its reply says the task stopped. A stream cut short does not say so."""
    await hold_while_cancelling()
    calls = _open_calls.get()
    if calls is not None and _state(task) in _ENDED_STATES | _PAUSED_STATES:
        calls.remove(call)


async def cancel_calls(calls: TurnCalls) -> None:
    """Cancel the task of each of *calls* that is still running, side by side."""
    calls.cancelling = True
    # One client for all: building one blocks the loop, which adds up over many calls.
    async with httpx.AsyncClient(timeout=CANCEL_BUDGET_SECONDS, limits=httpx.Limits(max_connections=None)) as client:
        await asyncio.gather(*(_cancel_call(client, call) for call in list(calls)))


async def _cancel_call(client: httpx.AsyncClient, call: OpenCall) -> None:
    try:
        async with asyncio.timeout(CANCEL_BUDGET_SECONDS):
            task_id = await _find_task(client, call)
            if task_id is None:
                logger.info("[A2A] %s has no task for a call that failed", call.endpoint)
                return
            state = _state(await _rpc(client, call, "GetTask", {"id": task_id, "historyLength": 0}))
            if state not in _ENDED_STATES and (call.resumes or state not in _PAUSED_STATES):
                state = _state(await _rpc(client, call, "CancelTask", {"id": task_id}))
            logger.info("[A2A] Task %s at %s is %s after the turn's cancel", task_id, call.endpoint, state)
    except TimeoutError:
        logger.warning("[A2A] %s did not confirm a cancel within %ss", call.endpoint, CANCEL_BUDGET_SECONDS)
    except Exception as exc:  # one agent's failure must not stop the other cancels
        logger.warning("[A2A] Could not cancel the task at %s: %s", call.endpoint, exc)


async def _find_task(client: httpx.AsyncClient, call: OpenCall) -> Optional[str]:
    """The id of the call's task. Waits for one that a call in flight has yet to create."""
    params: Dict[str, Any] = {"pageSize": _LIST_PAGE_SIZE}
    if call.context_id:
        params["contextId"] = call.context_id
    page_token = ""
    give_up_at = time.monotonic() + _FAILED_CALL_LOOKUP_SECONDS
    while call.task_id is None:
        listed = await _rpc(client, call, "ListTasks", {**params, "pageToken": page_token})
        # The a2a-sdk sends the full history if historyLength is unset; A2A leaves that to the server.
        for task in listed.get("tasks") or []:
            if any(message.get("messageId") == call.message_id for message in task.get("history") or []):
                return str(task["id"])
        page_token = listed.get("nextPageToken") or ""
        if not page_token:
            if not call.in_flight and time.monotonic() >= give_up_at:
                return None
            await asyncio.sleep(_LOOKUP_INTERVAL_SECONDS)
    return call.task_id


def _state(task: Any) -> Optional[str]:
    status = task.get("status") if isinstance(task, dict) else None
    return status.get("state") if isinstance(status, dict) else None


async def _rpc(client: httpx.AsyncClient, call: OpenCall, method: str, params: Dict[str, Any]) -> Dict[str, Any]:
    body = {"jsonrpc": "2.0", "id": f"{method}-{call.message_id}", "method": method, "params": params}
    response = await client.post(call.endpoint, json=body, headers=call.headers)
    response.raise_for_status()
    reply = response.json()
    if "error" in reply:
        # The code only: an agent's error text can carry user content.
        raise RuntimeError(f"{method} failed with JSON-RPC error code {reply['error'].get('code')}")
    return reply["result"]
