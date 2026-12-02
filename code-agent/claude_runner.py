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

"""Run one Claude Code session through the Claude Agent SDK.

The session runs with full autonomy (``bypassPermissions``) inside the task's
workspace: the container, the unprivileged CLI user and the scrubbed CLI
environment (see ``cli_launcher.py``) are the sandbox. No user or project
settings are loaded, so a cloned repo's ``.claude/settings.json`` cannot point
the CLI at another endpoint or add hooks.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, AsyncIterator, Awaitable, Callable

from claude_agent_sdk import (
    AssistantMessage,
    ClaudeAgentOptions,
    ResultMessage,
    TextBlock,
    ToolUseBlock,
    query,
)

from claude_endpoint import ClaudeEndpoint

LAUNCHER = Path(__file__).resolve().with_name("cli_launcher.py")
# Built-in tools for writing code. Web and agent-team tools are left out.
TOOLS = ["Read", "Write", "Edit", "MultiEdit", "Glob", "Grep", "Bash", "TodoWrite", "Agent"]

ProgressCallback = Callable[[str], Awaitable[None]]
QueryFn = Callable[..., AsyncIterator[Any]]


@dataclass(frozen=True)
class Budget:
    """Limits for one run; defaults mirror the agent card."""

    max_turns: int = 30
    max_cost_usd: float = 5.0
    timeout_seconds: int = 1800

    @classmethod
    def from_params(cls, raw: object) -> "Budget":
        if raw is None:
            return cls()
        if not isinstance(raw, dict):
            raise ValueError("budget must be an object")
        defaults = cls()
        try:
            budget = cls(
                max_turns=int(raw.get("max_turns", defaults.max_turns)),
                max_cost_usd=float(raw.get("max_cost_usd", defaults.max_cost_usd)),
                timeout_seconds=int(raw.get("timeout_seconds", defaults.timeout_seconds)),
            )
        except (TypeError, ValueError):
            raise ValueError("budget values must be numbers") from None
        if budget.max_turns <= 0 or budget.max_cost_usd <= 0 or budget.timeout_seconds <= 0:
            raise ValueError("budget values must be positive")
        return budget


@dataclass
class RunOutcome:
    """What the session reported when it ended."""

    subtype: str = "no_result"
    is_error: bool = True
    summary: str = ""
    session_id: str | None = None
    num_turns: int = 0
    cost_usd: float | None = None
    duration_ms: int | None = None
    usage: dict[str, Any] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)


def build_prompt(goal: str, acceptance_criteria: list[str], constraints: list[str]) -> str:
    """Render the task as the session's first user message."""
    parts = [f"# Goal\n\n{goal.strip()}"]
    if acceptance_criteria:
        items = "\n".join(f"- {item}" for item in acceptance_criteria)
        parts.append(
            f"# Acceptance criteria\n\nThe task is done when all of these hold:\n\n{items}"
        )
    if constraints:
        items = "\n".join(f"- {item}" for item in constraints)
        parts.append(f"# Constraints\n\n{items}")
    return "\n\n".join(parts)


def build_options(
    *,
    endpoint: ClaudeEndpoint,
    cwd: Path,
    home: Path,
    system_prompt_append: str,
    budget: Budget,
    run_as: str | None,
    stderr: Callable[[str], None] | None = None,
) -> ClaudeAgentOptions:
    """Options for one autonomous session confined to *cwd*."""
    from claude_agent_sdk import __file__ as sdk_file

    real_cli = Path(sdk_file).resolve().parent / "_bundled" / "claude"
    pass_env = {
        **endpoint.cli_env(),
        "HOME": str(home),
        "TMPDIR": str(home / "tmp"),
        # bypassPermissions is refused as root unless the CLI knows it is
        # sandboxed; the launcher drops to an unprivileged user anyway.
        "IS_SANDBOX": "1",
        "DISABLE_AUTOUPDATER": "1",
        "DISABLE_TELEMETRY": "1",
        "DISABLE_ERROR_REPORTING": "1",
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    env = {
        **pass_env,
        "CODE_AGENT_PASS_ENV": ",".join(sorted(pass_env)),
        "CODE_AGENT_REAL_CLI": str(real_cli),
    }
    if run_as:
        env["CODE_AGENT_RUN_AS"] = run_as
    return ClaudeAgentOptions(
        tools=list(TOOLS),
        system_prompt={"type": "preset", "preset": "claude_code", "append": system_prompt_append},
        permission_mode="bypassPermissions",
        setting_sources=[],
        strict_mcp_config=True,
        verbatim_prompts=True,
        cwd=str(cwd),
        cli_path=str(LAUNCHER),
        env=env,
        model=endpoint.model,
        max_turns=budget.max_turns,
        max_budget_usd=budget.max_cost_usd,
        stderr=stderr,
        client_app="prometheus-code-agent",
    )


def describe_tool_use(block: ToolUseBlock) -> str:
    """One status line for a tool call, without dumping file contents."""
    tool_input = block.input or {}
    if block.name == "Bash":
        detail = str(tool_input.get("description") or tool_input.get("command") or "")
    elif block.name in {"Read", "Write", "Edit", "MultiEdit"}:
        detail = str(tool_input.get("file_path") or "")
    elif block.name in {"Glob", "Grep"}:
        detail = str(tool_input.get("pattern") or "")
    elif block.name == "Agent":
        detail = str(tool_input.get("description") or "")
    elif block.name == "TodoWrite":
        detail = "updated plan"
    else:
        detail = json.dumps(tool_input, default=str)
    detail = " ".join(detail.split())
    if len(detail) > 160:
        detail = detail[:159] + "…"
    return f"{block.name}: {detail}" if detail else block.name


async def run_session(
    prompt: str,
    options: ClaudeAgentOptions,
    on_progress: ProgressCallback,
    *,
    query_fn: QueryFn = query,
) -> RunOutcome:
    """Drive the session to its result, reporting each step through *on_progress*."""
    outcome = RunOutcome()
    last_text = ""
    async for message in query_fn(prompt=prompt, options=options):
        if isinstance(message, AssistantMessage):
            if message.parent_tool_use_id is not None:
                continue  # subagent internals: the spawning Agent call was reported
            for block in message.content:
                if isinstance(block, ToolUseBlock):
                    await on_progress(describe_tool_use(block))
                elif isinstance(block, TextBlock) and block.text.strip():
                    last_text = block.text.strip()
                    await on_progress(last_text)
        elif isinstance(message, ResultMessage):
            outcome = RunOutcome(
                subtype=message.subtype,
                is_error=message.is_error,
                summary=(message.result or last_text or "").strip(),
                session_id=message.session_id,
                num_turns=message.num_turns,
                cost_usd=message.total_cost_usd,
                duration_ms=message.duration_ms,
                usage=dict(message.usage or {}),
                errors=list(message.errors or []),
            )
    if outcome.subtype == "no_result":
        outcome.summary = last_text
        outcome.errors.append("Claude Code ended without a result message")
    return outcome
