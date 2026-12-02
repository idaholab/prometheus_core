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

"""Tests for the Code agent's request handling.

`run_session` (the Claude Code call) and DeepLynx are faked; git runs for real
in a temporary workspace root.
"""

import asyncio
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

import agent as agent_module
from agent import CodeAgent
from claude_endpoint import ClaudeEndpoint
from claude_runner import RunOutcome

AGENT_DIR = Path(__file__).resolve().parents[1]
ENDPOINT = ClaudeEndpoint(base_url="https://llm.example", auth_token="tok", model="claude-x")


@pytest.fixture
def code_agent(tmp_path, monkeypatch) -> CodeAgent:
    monkeypatch.setenv("CODE_AGENT_WORKSPACE_ROOT", str(tmp_path / "ws"))
    monkeypatch.delenv("CODE_AGENT_RUN_AS", raising=False)
    monkeypatch.setattr(agent_module, "resolve_claude_endpoint", lambda alias: ENDPOINT)
    monkeypatch.setattr(agent_module.ConnectionConfig, "from_env", staticmethod(lambda: "cfg"))
    agent = CodeAgent(agent_name="Code Agent", agent_card_path=str(AGENT_DIR / "agent_card.json"))
    agent.send_deeplynx_artifact = AsyncMock(
        return_value=SimpleNamespace(artifact_id="art-1", uri="deeplynx://x/items/1")
    )
    return agent


def _fake_session(edit=None, outcome=None):
    async def fake(prompt, options, on_progress):
        await on_progress("Write: hello.py")
        if edit:
            edit(Path(options.cwd))
        return outcome or RunOutcome(
            subtype="success",
            is_error=False,
            summary="Added hello.py",
            session_id="s1",
            num_turns=3,
            cost_usd=0.12,
            duration_ms=900,
        )

    return fake


def test_build_app_loads_agent_card():
    agent = CodeAgent(agent_name="Code Agent", agent_card_path=str(AGENT_DIR / "agent_card.json"))

    assert agent.build_app(register_on_startup=False) is not None
    skill = agent.agent_card.skills[0]
    assert skill.id == "write_code"


@pytest.mark.parametrize(
    ("params", "error"),
    [
        ({}, "goal is required"),
        ({"goal": "  "}, "goal is required"),
        ({"goal": "x", "output": "branch"}, "not supported yet"),
        ({"goal": "x", "session_id": "abc"}, "session_id"),
        ({"goal": "x", "repo": {"url": "file:///etc"}}, "https://"),
        ({"goal": "x", "repo": {"url": "https://h/r", "ref": "--upload-pack=x"}}, "must not start"),
        ({"goal": "x", "repo": {"ref": "main"}}, "without repo.url"),
        ({"goal": "x", "repo": "https://h/r"}, "repo must be an object"),
        ({"goal": "x", "acceptance_criteria": "tests pass"}, "list of strings"),
        ({"goal": "x", "budget": {"max_turns": 0}}, "positive"),
        ({"goal": "x", "budget": {"max_turns": "many"}}, "numbers"),
        ({"goal": "x", "budget": 5}, "budget must be an object"),
    ],
)
async def test_execute_rejects_invalid_input(code_agent, context, event_queue, params, error):
    result = await code_agent._execute(params, context, event_queue)

    assert result["status"] == "error"
    assert error in result["error"]


async def test_execute_returns_change_and_uploads_patch(
    code_agent, context, event_queue, monkeypatch
):
    def edit(repo: Path) -> None:
        (repo / "hello.py").write_text("print('hi')\n")

    monkeypatch.setattr(agent_module, "run_session", _fake_session(edit))

    result = await code_agent._execute(
        {"goal": "Add hello.py", "acceptance_criteria": ["it prints hi"]}, context, event_queue
    )

    assert result["status"] == "success"
    assert result["summary"] == "Added hello.py"
    assert result["files_changed"] == ["hello.py"]
    assert "+print('hi')" in result["diff_preview"]
    assert result["patch_artifact"] == {"artifact_id": "art-1", "uri": "deeplynx://x/items/1"}
    assert result["cost_usd"] == 0.12
    assert result["model"] == "claude-x"
    upload = code_agent.send_deeplynx_artifact.await_args.kwargs
    assert upload["mime_type"] == "text/x-diff"
    assert upload["storage_config"] == "cfg"
    # The patch file lived outside the workspace, and the workspace is gone.
    assert not upload["file_path"].exists()
    assert not any((Path(code_agent.workspace_root)).iterdir())


async def test_execute_without_changes_skips_upload(code_agent, context, event_queue, monkeypatch):
    monkeypatch.setattr(agent_module, "run_session", _fake_session())

    result = await code_agent._execute({"goal": "Look around"}, context, event_queue)

    assert result["status"] == "success"
    assert result["files_changed"] == []
    assert result["patch_artifact"] is None
    code_agent.send_deeplynx_artifact.assert_not_awaited()


async def test_execute_reports_session_errors(code_agent, context, event_queue, monkeypatch):
    outcome = RunOutcome(subtype="error_max_budget_usd", is_error=True, errors=[])
    monkeypatch.setattr(agent_module, "run_session", _fake_session(outcome=outcome))

    result = await code_agent._execute({"goal": "x"}, context, event_queue)

    assert result["status"] == "error"
    assert result["error"] == "error_max_budget_usd"
    assert result["stop_reason"] == "error_max_budget_usd"


async def test_execute_times_out_but_keeps_partial_change(
    code_agent, context, event_queue, monkeypatch
):
    async def slow(prompt, options, on_progress):
        (Path(options.cwd) / "partial.txt").write_text("half\n")
        await asyncio.sleep(10)

    monkeypatch.setattr(agent_module, "run_session", slow)

    result = await code_agent._execute(
        {"goal": "x", "budget": {"timeout_seconds": 1}}, context, event_queue
    )

    assert result["status"] == "error"
    assert result["stop_reason"] == "timeout"
    assert result["files_changed"] == ["partial.txt"]


async def test_execute_reports_clone_failure(code_agent, context, event_queue, monkeypatch):
    run = AsyncMock()
    monkeypatch.setattr(agent_module, "run_session", run)

    result = await code_agent._execute(
        {"goal": "x", "repo": {"url": "https://127.0.0.1:9/none.git"}}, context, event_queue
    )

    assert result["status"] == "error"
    assert "git clone failed" in result["error"]
    run.assert_not_awaited()
