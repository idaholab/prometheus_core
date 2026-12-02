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
Code Agent.

Implements coding goals with Claude Code, driven through the Claude Agent SDK.
Each task gets a fresh git workspace (empty, or a clone of a public https
repo); Claude works in it autonomously within the request's budget, and the
agent returns a summary, the change as a patch uploaded to DeepLynx, and cost.
"""

import asyncio
import logging
import os
import tempfile
from pathlib import Path
from typing import Any

from prometheus_api import load_prompt
from prometheus_api.agent import EventQueue, PrometheusAgent, RequestContext
from prometheus_api.storage_client import ConnectionConfig

from claude_endpoint import DEFAULT_ALIAS, resolve_claude_endpoint
from claude_runner import Budget, build_options, build_prompt, run_session
from workspace import (
    WorkspaceError,
    collect_change,
    create_workspace,
    remove_workspace,
    validate_repo,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger(__name__)

PROMPTS_DIR = Path(__file__).resolve().with_name("prompts")
PATCH_JSON_TYPE = "prometheus.code_agent.patch.v1"
# Inline previews of the patch stay small; the full patch is the artifact.
DIFF_PREVIEW_CHARS = 20_000


def _string_list(params: dict[str, Any], key: str) -> list[str]:
    value = params.get(key) or []
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
        raise ValueError(f"{key} must be a list of strings")
    return [item for item in value if item.strip()]


class CodeAgent(PrometheusAgent):
    """Code Agent."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.workspace_root = Path(os.getenv("CODE_AGENT_WORKSPACE_ROOT", "/workspaces"))
        # Unprivileged user the CLI runs as; empty runs it as the agent's user
        # (local development).
        self.run_as = os.getenv("CODE_AGENT_RUN_AS", "").strip() or None
        self.model_alias = os.getenv("CODE_AGENT_MODEL_ALIAS", "").strip() or DEFAULT_ALIAS
        self.keep_workspaces = os.getenv("CODE_AGENT_KEEP_WORKSPACES", "").strip() == "1"

    async def _execute(
        self,
        params: dict[str, Any],
        context: RequestContext,
        event_queue: EventQueue,
    ) -> dict[str, Any]:
        try:
            request = self._parse_request(params)
        except ValueError as exc:
            return {"status": "error", "error": str(exc)}
        goal, acceptance_criteria, constraints, url, ref, budget = request

        endpoint = resolve_claude_endpoint(self.model_alias)
        storage_config = ConnectionConfig.from_env()

        await self.declare_long_running(
            context, event_queue, estimate_seconds=min(budget.timeout_seconds, 600)
        )
        await self.send_status_update(
            context, event_queue, message=f"Preparing workspace{f' from {url}' if url else ''}…"
        )
        self.workspace_root.mkdir(parents=True, exist_ok=True)
        try:
            workspace = await create_workspace(
                self.workspace_root,
                str(context.task_id or "task"),
                url=url,
                ref=ref,
                owner=self.run_as,
            )
        except WorkspaceError as exc:
            return {"status": "error", "error": str(exc)}

        try:

            async def progress(message: str) -> None:
                await self.send_status_update(context, event_queue, message=message)

            options = build_options(
                endpoint=endpoint,
                cwd=workspace.repo,
                home=workspace.home,
                system_prompt_append=load_prompt("system_prompt.txt", prompts_dir=PROMPTS_DIR),
                budget=budget,
                run_as=self.run_as,
                stderr=lambda line: logger.debug("claude: %s", line),
            )
            prompt = build_prompt(goal, acceptance_criteria, constraints)
            try:
                outcome = await asyncio.wait_for(
                    run_session(prompt, options, progress), budget.timeout_seconds
                )
            except asyncio.TimeoutError:
                outcome = None

            change = await collect_change(workspace)
            patch_artifact = None
            if change.patch:
                # Written outside the workspace: Claude owns that tree and
                # could plant a symlink where this process writes.
                with tempfile.TemporaryDirectory(prefix="code-agent-") as scratch:
                    patch_file = Path(scratch) / "change.patch"
                    patch_file.write_text(change.patch, encoding="utf-8")
                    reference = await self.send_deeplynx_artifact(
                        context,
                        event_queue,
                        file_path=patch_file,
                        name="change.patch",
                        description=f"Code change for: {goal[:200]}",
                        storage_config=storage_config,
                        mime_type="text/x-diff",
                        json_type=PATCH_JSON_TYPE,
                        metadata={"base_commit": workspace.base_commit, "repo_url": url or ""},
                    )
                patch_artifact = {"artifact_id": reference.artifact_id, "uri": reference.uri}
        finally:
            if not self.keep_workspaces:
                remove_workspace(workspace)

        result: dict[str, Any] = {
            "files_changed": change.files,
            "diffstat": change.stat,
            "diff_preview": change.patch[:DIFF_PREVIEW_CHARS],
            "diff_truncated": len(change.patch) > DIFF_PREVIEW_CHARS,
            "patch_artifact": patch_artifact,
            "base_commit": workspace.base_commit,
            "repo": {"url": url, "ref": ref} if url else None,
        }
        if outcome is None:
            result.update(
                status="error",
                error=f"Timed out after {budget.timeout_seconds}s",
                stop_reason="timeout",
            )
            return result
        result.update(
            status="error" if outcome.is_error else "success",
            summary=outcome.summary,
            stop_reason=outcome.subtype,
            session_id=outcome.session_id,
            num_turns=outcome.num_turns,
            cost_usd=outcome.cost_usd,
            duration_ms=outcome.duration_ms,
            usage=outcome.usage,
            model=endpoint.model,
        )
        if outcome.is_error:
            result["error"] = "; ".join(outcome.errors) or outcome.subtype
        return result

    @staticmethod
    def _parse_request(
        params: dict[str, Any],
    ) -> tuple[str, list[str], list[str], str | None, str | None, Budget]:
        goal = params.get("goal")
        if not isinstance(goal, str) or not goal.strip():
            raise ValueError("goal is required")
        output = params.get("output") or "diff"
        if output != "diff":
            raise ValueError(f"output {output!r} is not supported yet; use 'diff'")
        if params.get("session_id"):
            raise ValueError("session_id (resuming a previous run) is not supported yet")
        url, ref = validate_repo(params.get("repo"))
        return (
            goal,
            _string_list(params, "acceptance_criteria"),
            _string_list(params, "constraints"),
            url,
            ref,
            Budget.from_params(params.get("budget")),
        )


if __name__ == "__main__":
    agent = CodeAgent(agent_name="Code Agent")
    agent.run()
