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

"""Tests for OrchestratorAgent._commands_endpoint (GET /commands).

The frontend chat autocomplete reads this endpoint. It lists the built-in
slash commands, then one row per registered workflow, from the same registry
that /help reads.

Builds a tiny standalone Starlette app around the unbound endpoint function
(it makes no use of `self`), as test_stage_upload_endpoint.py does, rather
than constructing a full OrchestratorAgent.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any, Callable, Dict, List

import httpx
import pytest
import runtime_stub  # noqa: F401  (installs prometheus_api.agent stubs)
from starlette.applications import Starlette
from starlette.routing import Route

from orchestrator import debug_commands, runtime
from orchestrator.service import OrchestratorAgent

BASE_URL = "http://testserver"

BUILTIN_COMMANDS = [
    {
        "name": "agents",
        "usage": "/agents",
        "description": "List registered agents and their advertised skills.",
        "kind": "builtin",
    },
    {
        "name": "artifacts",
        "usage": "/artifacts",
        "description": "List artifacts registered for this conversation.",
        "kind": "builtin",
    },
    {
        "name": "forget",
        "usage": "/forget",
        "description": "Forget stored OSTI knowledge facts.",
        "kind": "builtin",
    },
    {
        "name": "help",
        "usage": "/help",
        "description": "List all available commands.",
        "kind": "builtin",
    },
    {
        "name": "tasks",
        "usage": "/tasks [id]",
        "description": "List tasks, or inspect one with /tasks <id>.",
        "kind": "builtin",
    },
    {
        "name": "workflows",
        "usage": "/workflows",
        "description": "List all currently registered workflows.",
        "kind": "builtin",
    },
]

_commands_endpoint = OrchestratorAgent._commands_endpoint


async def _route(request):
    return await _commands_endpoint(None, request)


def _build_app() -> Starlette:
    return Starlette(routes=[Route("/commands", _route, methods=["GET"])])


def workflow_card(**overrides: Any) -> Dict[str, Any]:
    """Return one workflow registry catalog card, in the shape get_catalog() returns."""
    card = {
        "id": "thermal.quick_check",
        "version": "2.1.0",
        "display_name": "Quick Thermal Check",
        "summary": "Run the agent's thermal checks.",
        "category": "Thermal",
        "requires_approval": False,
        "estimated_duration_seconds": 30,
        "owner": "thermal-agent",
        "source": "agent_card",
    }
    card.update(overrides)
    return card


@pytest.fixture
def use_catalog(monkeypatch) -> Callable[[List[Dict[str, Any]]], None]:
    """Enable the workflow library and serve the given catalog from a fake registry.

    list_all() returns one compiled-workflow stand-in per card, carrying the
    definition attributes that find_workflow_by_command reads.
    """

    def _use(catalog: List[Dict[str, Any]]) -> None:
        workflows = [
            SimpleNamespace(
                definition=SimpleNamespace(
                    id=card["id"],
                    name=card["display_name"],
                    ui=SimpleNamespace(display_name=card["display_name"]),
                )
            )
            for card in catalog
        ]
        registry = SimpleNamespace(get_catalog=lambda: catalog, list_all=lambda: workflows)
        monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", True)
        monkeypatch.setattr(debug_commands, "get_workflow_registry", lambda: registry)

    return _use


async def get_commands() -> httpx.Response:
    transport = httpx.ASGITransport(app=_build_app())
    async with httpx.AsyncClient(transport=transport, base_url=BASE_URL) as client:
        return await client.get("/commands")


@pytest.mark.asyncio
async def test_commands_endpoint_lists_builtins_and_workflows(use_catalog):
    use_catalog([workflow_card()])

    resp = await get_commands()

    assert resp.status_code == 200
    assert resp.json() == {
        "commands": [
            *BUILTIN_COMMANDS,
            {
                "name": "thermal_quick_check",
                "usage": "/thermal_quick_check [details]",
                "kind": "workflow",
                "description": "Run the agent's thermal checks.",
            },
        ]
    }


@pytest.mark.asyncio
async def test_commands_endpoint_lists_only_builtins_when_workflow_library_disabled(use_catalog, monkeypatch):
    use_catalog([workflow_card()])
    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", False)

    resp = await get_commands()

    assert resp.status_code == 200
    assert resp.json() == {"commands": BUILTIN_COMMANDS}


@pytest.mark.asyncio
async def test_commands_endpoint_omits_workflow_whose_slug_is_a_builtin_name(use_catalog):
    use_catalog(
        [workflow_card(id="help", display_name="Help Workflow", summary="Shadow the help command."), workflow_card()]
    )

    resp = await get_commands()

    assert resp.status_code == 200
    commands = resp.json()["commands"]
    assert [command["name"] for command in commands].count("help") == 1
    assert commands == [
        *BUILTIN_COMMANDS,
        {
            "name": "thermal_quick_check",
            "usage": "/thermal_quick_check [details]",
            "kind": "workflow",
            "description": "Run the agent's thermal checks.",
        },
    ]


@pytest.mark.asyncio
async def test_commands_endpoint_falls_back_to_display_name_without_summary(use_catalog):
    use_catalog([workflow_card(summary="")])

    resp = await get_commands()

    assert resp.status_code == 200
    assert resp.json()["commands"][-1] == {
        "name": "thermal_quick_check",
        "usage": "/thermal_quick_check [details]",
        "kind": "workflow",
        "description": "Quick Thermal Check",
    }


@pytest.mark.asyncio
async def test_commands_endpoint_lists_one_row_per_workflow_slug(use_catalog):
    # Both ids slug to /thermal_check; the command starts the exact-id match, so that row is listed.
    use_catalog(
        [
            workflow_card(id="thermal.check", display_name="Dotted Thermal Check", summary="Dotted id summary."),
            workflow_card(id="thermal_check", display_name="Exact Thermal Check", summary="Exact id summary."),
        ]
    )

    resp = await get_commands()

    assert resp.status_code == 200
    assert resp.json()["commands"][len(BUILTIN_COMMANDS) :] == [
        {
            "name": "thermal_check",
            "usage": "/thermal_check [details]",
            "kind": "workflow",
            "description": "Exact id summary.",
        }
    ]
