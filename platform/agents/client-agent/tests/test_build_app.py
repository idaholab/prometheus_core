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

"""Test that the client-agent's server builds, as in the agent template."""

from pathlib import Path

import httpx
import pytest

from orchestrator import runtime
from orchestrator.service import OrchestratorAgent

AGENT_DIR = Path(__file__).resolve().parents[1]


@pytest.fixture(autouse=True)
def agent_env(monkeypatch) -> None:
    """Let build_app() run offline: it requires a bearer secret, and the
    in-memory task store keeps it off Redis."""
    monkeypatch.setenv("AGENT_SECRET", "test-secret")
    monkeypatch.setenv("PROMETHEUS_TASK_STORE", "memory")


def test_build_app_loads_agent_card():
    agent = OrchestratorAgent()
    # A relative path resolves against the running script, which under pytest
    # isn't this directory, so point at the card's absolute path.
    agent.agent_card_path = str(AGENT_DIR / "agent_card.json")

    # Builds the server as run() would, which loads agent_card.json and any
    # workflows/, without starting it or registering with LiteLLM.
    assert agent.build_app(register_on_startup=False) is not None
    assert agent.agent_card.skills


@pytest.mark.asyncio
async def test_commands_endpoint_requires_agent_bearer(monkeypatch):
    # The built-in rows need no workflow registry, so keep /commands off it.
    monkeypatch.setattr(runtime, "ENABLE_WORKFLOW_LIBRARY", False)
    agent = OrchestratorAgent()
    agent.agent_card_path = str(AGENT_DIR / "agent_card.json")
    app = agent.build_app(register_on_startup=False)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        anonymous = await client.get("/commands")
        authorized = await client.get("/commands", headers={"Authorization": "Bearer test-secret"})

    assert anonymous.status_code == 401
    assert authorized.status_code == 200
    assert "help" in [command["name"] for command in authorized.json()["commands"]]


@pytest.mark.asyncio
async def test_startup_refuses_a_compaction_threshold_that_is_not_a_number(monkeypatch):
    # At startup, so a mistyped setting stops the service instead of failing every turn.
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION", "true")
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS", "32k")
    refreshed = []
    monkeypatch.setattr(runtime, "refresh_dynamic_components", lambda trigger: refreshed.append(trigger))

    with pytest.raises(ValueError, match="ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS"):
        await OrchestratorAgent()._on_startup()

    assert refreshed == []


@pytest.mark.asyncio
@pytest.mark.parametrize("flag", [None, "false"])
async def test_startup_ignores_the_compaction_threshold_while_compaction_is_off(monkeypatch, flag):
    # The setting has no effect with compaction off, so a mistyped one does not stop the service.
    if flag is None:
        monkeypatch.delenv("ORCHESTRATOR_COMPACTION", raising=False)
    else:
        monkeypatch.setenv("ORCHESTRATOR_COMPACTION", flag)
    monkeypatch.setenv("ORCHESTRATOR_COMPACTION_THRESHOLD_TOKENS", "32k")
    monkeypatch.setattr(runtime, "DISCOVERY_REFRESH_SECONDS", 0)
    refreshed = []

    async def refresh(trigger):
        refreshed.append(trigger)

    monkeypatch.setattr(runtime, "refresh_dynamic_components", refresh)

    await OrchestratorAgent()._on_startup()

    assert refreshed == ["startup"]
