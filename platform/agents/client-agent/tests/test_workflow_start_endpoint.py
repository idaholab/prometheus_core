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

"""Tests for OrchestratorAgent._workflow_start_endpoint (POST /workflows/{id}/start).

The endpoint runs a chat turn outside the A2A path, so it must begin the turn itself:
without one, every store of the request tags its messages with a fresh one-off turn id.
Builds a standalone Starlette app around the unbound endpoint, as
test_commands_endpoint.py does.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any, Dict, List

import httpx
import pytest
import runtime_stub  # noqa: F401  (installs prometheus_api.agent stubs)
from starlette.applications import Starlette
from starlette.routing import Route

import conversation_store
from orchestrator import runtime, service, task_tracking
from orchestrator.models import ConversationRequest, ConversationResponse
from orchestrator.service import OrchestratorAgent


async def _route(request):
    return await OrchestratorAgent._workflow_start_endpoint(None, request)


@pytest.fixture
def seen(monkeypatch) -> List[Dict[str, Any]]:
    """Serve one healthy workflow and record what chat() sees of the current turn."""
    records: List[Dict[str, Any]] = []

    async def fake_chat(request: ConversationRequest) -> ConversationResponse:
        turn = task_tracking.current_turn()
        records.append(
            {
                "conversation_id": request.conversation_id,
                "turn_conversation_id": turn.conversation_id if turn is not None else None,
                # What two stores of this request would tag their messages with.
                "store_turn_ids": [conversation_store._current_turn()[0] for _ in range(2)],
            }
        )
        return ConversationResponse(conversation_id=request.conversation_id or "", message="started")

    async def healthy(workflow) -> None:
        return None

    registry = SimpleNamespace(get=lambda workflow_id, version=None: SimpleNamespace(id=workflow_id))
    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", True)
    monkeypatch.setattr(service, "get_workflow_registry", lambda: registry)
    monkeypatch.setattr(service, "verify_workflow_source_health", healthy)
    monkeypatch.setattr(service, "chat", fake_chat)
    return records


async def _start(body: Dict[str, Any]) -> httpx.Response:
    app = Starlette(routes=[Route("/workflows/{workflow_id}/start", _route, methods=["POST"])])
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver") as client:
        return await client.post("/workflows/thermal.quick_check/start", json=body)


@pytest.mark.asyncio
async def test_every_store_of_a_catalog_start_shares_one_turn(seen) -> None:
    response = await _start({"conversation_id": "c1"})

    assert response.status_code == 200
    (record,) = seen
    assert record["turn_conversation_id"] == "c1"
    first, second = record["store_turn_ids"]
    assert first == second


@pytest.mark.asyncio
async def test_a_catalog_start_without_a_conversation_gets_one_before_the_turn(seen) -> None:
    response = await _start({})

    (record,) = seen
    assert record["conversation_id"]
    assert record["turn_conversation_id"] == record["conversation_id"]
    assert response.json()["conversation_id"] == record["conversation_id"]
