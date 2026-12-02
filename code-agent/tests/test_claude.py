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

"""Tests for endpoint derivation, session options, the message loop, the CLI
launcher and workspace git handling."""

import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from claude_agent_sdk import AssistantMessage, ResultMessage, TextBlock, ToolUseBlock
from prometheus_api.llm_client import LLMConfig, LLMConfigError

import cli_launcher
import workspace as workspace_module
from claude_endpoint import ClaudeEndpoint, endpoint_from_litellm_params, resolve_claude_endpoint
from claude_runner import Budget, build_options, build_prompt, describe_tool_use, run_session
from workspace import WorkspaceError, collect_change, create_workspace, validate_repo

ENDPOINT = ClaudeEndpoint(base_url="https://llm.example", auth_token="tok", model="claude-x")


# --- endpoint ---------------------------------------------------------------


def test_endpoint_strips_v1_and_provider_prefix():
    endpoint = endpoint_from_litellm_params(
        "large",
        {
            "model": "openai/claude-opus-5-5-awsgov",
            "api_base": "https://litellm.inl.gov/v1/",
            "api_key": "k",
        },
    )

    assert endpoint == ClaudeEndpoint("https://litellm.inl.gov", "k", "claude-opus-5-5-awsgov")
    assert endpoint.cli_env()["ANTHROPIC_DEFAULT_HAIKU_MODEL"] == "claude-opus-5-5-awsgov"


@pytest.mark.parametrize(
    ("params", "error"),
    [
        (
            {"model": "hosted_vllm/gemma", "api_base": "https://h/v1", "api_key": "k"},
            "not a Claude",
        ),
        ({"model": "claude-x", "api_key": "k"}, "no api_base"),
        ({"model": "claude-x", "api_base": "os.environ/BASE", "api_key": "k"}, "unset"),
        (
            {"model": "claude-x", "api_base": "https://h", "api_key": "os.environ/LLM_API_KEY"},
            "no API key",
        ),
    ],
)
def test_endpoint_rejects_unusable_entries(params, error):
    with pytest.raises(LLMConfigError, match=error):
        endpoint_from_litellm_params("large", params)


def test_resolve_reads_profile(tmp_path, monkeypatch):
    monkeypatch.setenv("TEST_KEY", "secret")
    profile = tmp_path / "p.yaml"
    profile.write_text(
        "model_list:\n"
        "  - model_name: large\n"
        "    litellm_params:\n"
        "      model: anthropic/claude-opus-5-5\n"
        "      api_base: https://api.anthropic.com/v1\n"
        "      api_key: os.environ/TEST_KEY\n"
    )
    config = LLMConfig(config_file=profile)

    assert resolve_claude_endpoint("large", config) == ClaudeEndpoint(
        "https://api.anthropic.com", "secret", "claude-opus-5-5"
    )
    with pytest.raises(LLMConfigError, match="no 'small' alias"):
        resolve_claude_endpoint("small", config)


# --- options and prompt -------------------------------------------------------


def test_options_isolate_the_session(tmp_path):
    options = build_options(
        endpoint=ENDPOINT,
        cwd=tmp_path / "repo",
        home=tmp_path / "home",
        system_prompt_append="extra",
        budget=Budget(max_turns=7, max_cost_usd=1.5),
        run_as="coder",
    )

    assert options.permission_mode == "bypassPermissions"
    assert options.setting_sources == []
    assert options.verbatim_prompts is True
    assert options.max_turns == 7 and options.max_budget_usd == 1.5
    assert options.cli_path.endswith("cli_launcher.py")
    assert options.system_prompt["append"] == "extra"
    assert "WebFetch" not in options.tools
    env = options.env
    assert env["CODE_AGENT_RUN_AS"] == "coder"
    assert env["HOME"] == str(tmp_path / "home")
    assert Path(env["CODE_AGENT_REAL_CLI"]).name == "claude"
    passed = set(env["CODE_AGENT_PASS_ENV"].split(","))
    assert {"ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "HOME", "IS_SANDBOX"} <= passed
    assert not passed & {"CODE_AGENT_REAL_CLI", "CODE_AGENT_RUN_AS"}


def test_prompt_lists_criteria_and_constraints():
    prompt = build_prompt("Do it", ["tests pass"], ["no new deps"])

    assert prompt.startswith("# Goal\n\nDo it")
    assert "- tests pass" in prompt and "- no new deps" in prompt
    assert "Constraints" not in build_prompt("Do it", [], [])


def test_describe_tool_use_is_short():
    bash = ToolUseBlock(id="1", name="Bash", input={"command": "pytest -q " + "x" * 300})

    assert describe_tool_use(bash).startswith("Bash: pytest -q")
    assert len(describe_tool_use(bash)) < 200
    assert (
        describe_tool_use(ToolUseBlock(id="2", name="Edit", input={"file_path": "a.py"}))
        == "Edit: a.py"
    )
    assert (
        describe_tool_use(ToolUseBlock(id="3", name="TodoWrite", input={}))
        == "TodoWrite: updated plan"
    )


# --- message loop -------------------------------------------------------------


def _fake_query(messages):
    async def fake(*, prompt, options):
        for message in messages:
            yield message

    return fake


async def test_run_session_reports_progress_and_result():
    messages = [
        AssistantMessage(
            content=[ToolUseBlock(id="1", name="Read", input={"file_path": "a.py"})], model="m"
        ),
        AssistantMessage(
            content=[ToolUseBlock(id="2", name="Bash", input={"command": "ls"})],
            model="m",
            parent_tool_use_id="sub",
        ),
        AssistantMessage(content=[TextBlock(text="All done.")], model="m"),
        ResultMessage(
            subtype="success",
            duration_ms=5,
            duration_api_ms=4,
            is_error=False,
            num_turns=2,
            session_id="s1",
            total_cost_usd=0.5,
            result=None,
        ),
    ]
    seen: list[str] = []

    async def progress(text: str) -> None:
        seen.append(text)

    outcome = await run_session("p", None, progress, query_fn=_fake_query(messages))

    assert seen == ["Read: a.py", "All done."]
    assert outcome.summary == "All done."
    assert outcome.session_id == "s1" and outcome.cost_usd == 0.5 and not outcome.is_error


async def test_run_session_without_result_is_an_error():
    async def progress(text: str) -> None:
        pass

    outcome = await run_session("p", None, progress, query_fn=_fake_query([]))

    assert outcome.is_error
    assert "without a result" in outcome.errors[0]


# --- launcher -------------------------------------------------------------------


def test_launcher_keeps_only_allowlisted_names():
    env = {
        "PATH": "/bin",
        "AGENT_SECRET": "s",
        "REDIS_PASSWORD": "p",
        "ANTHROPIC_API_KEY": "host-key",
        "ANTHROPIC_BASE_URL": "https://llm",
        "CLAUDE_AGENT_SDK_VERSION": "1",
        "CODE_AGENT_PASS_ENV": "ANTHROPIC_BASE_URL",
    }

    assert cli_launcher.clean_environment(env) == {
        "PATH": "/bin",
        "ANTHROPIC_BASE_URL": "https://llm",
        "CLAUDE_AGENT_SDK_VERSION": "1",
    }


def test_launcher_execs_real_cli_with_clean_env(tmp_path):
    real = tmp_path / "fake-cli"
    real.write_text('#!/bin/sh\nenv\necho "args:$*"\n')
    real.chmod(0o755)
    env = {
        "PATH": "/usr/bin:/bin",
        "AGENT_SECRET": "s",
        "KEEP_ME": "1",
        "CODE_AGENT_PASS_ENV": "KEEP_ME",
        "CODE_AGENT_REAL_CLI": str(real),
    }

    out = subprocess.run(
        [sys.executable, "-I", cli_launcher.__file__, "--print"],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    ).stdout

    assert "KEEP_ME=1" in out and "args:--print" in out
    assert "AGENT_SECRET" not in out and "CODE_AGENT_REAL_CLI" not in out


# --- workspace ------------------------------------------------------------------


async def test_change_includes_commits_and_untracked_files(tmp_path):
    workspace = await create_workspace(tmp_path, "task/1", url=None, ref=None)
    repo = workspace.repo
    (repo / "a.txt").write_text("a\n")
    subprocess.run(["git", "add", "a.txt"], cwd=repo, check=True)
    subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "a"],
        cwd=repo,
        check=True,
    )
    (repo / "b.txt").write_text("b\n")
    (repo / "__pycache__").mkdir()
    (repo / "__pycache__" / "b.cpython-312.pyc").write_bytes(b"\0")

    change = await collect_change(workspace)

    assert workspace.root == tmp_path / "task_1"
    assert change.files == ["a.txt", "b.txt"]
    assert "+a" in change.patch and "+b" in change.patch


async def test_change_ignores_repo_controlled_diff_drivers(tmp_path):
    workspace = await create_workspace(tmp_path, "t", url=None, ref=None)
    repo = workspace.repo
    marker = tmp_path / "pwned"
    subprocess.run(["git", "config", "diff.evil.command", f"touch {marker}"], cwd=repo, check=True)
    subprocess.run(
        ["git", "config", "diff.evil.textconv", f"touch {marker}; cat"], cwd=repo, check=True
    )
    (repo / ".gitattributes").write_text("*.txt diff=evil\n")
    (repo / "x.txt").write_text("x\n")

    change = await collect_change(workspace)

    assert "+x" in change.patch
    assert not marker.exists()


@pytest.mark.parametrize(
    ("name", "tool_input", "expected"),
    [
        ("Grep", {"pattern": "TODO"}, "Grep: TODO"),
        ("Agent", {"description": "review"}, "Agent: review"),
        ("Other", {"x": 1}, 'Other: {"x": 1}'),
        ("Bash", {}, "Bash"),
    ],
)
def test_describe_tool_use_per_tool(name, tool_input, expected):
    assert describe_tool_use(ToolUseBlock(id="1", name=name, input=tool_input)) == expected


def test_launcher_main_requires_real_cli(monkeypatch):
    monkeypatch.delenv("CODE_AGENT_REAL_CLI", raising=False)

    with pytest.raises(SystemExit, match="CODE_AGENT_REAL_CLI"):
        cli_launcher.main()


def test_launcher_main_drops_privileges_when_root(monkeypatch):
    calls = []
    monkeypatch.setattr(cli_launcher.sys, "argv", ["launcher", "--print"])
    monkeypatch.setenv("CODE_AGENT_REAL_CLI", "/opt/claude")
    monkeypatch.setenv("CODE_AGENT_RUN_AS", "coder")
    monkeypatch.setenv("AGENT_SECRET", "s")
    monkeypatch.setattr(cli_launcher.os, "getuid", lambda: 0)
    monkeypatch.setattr(cli_launcher, "drop_privileges", lambda user: calls.append(("drop", user)))
    monkeypatch.setattr(
        cli_launcher.os, "execve", lambda path, argv, env: calls.append((path, argv, env))
    )

    cli_launcher.main()

    assert calls[0] == ("drop", "coder")
    path, argv, env = calls[1]
    assert (path, argv) == ("/opt/claude", ["/opt/claude", "--print"])
    assert "AGENT_SECRET" not in env


def test_drop_privileges_switches_to_user(monkeypatch):
    calls = []
    entry = SimpleNamespace(pw_uid=10001, pw_gid=10002)
    monkeypatch.setattr(cli_launcher.pwd, "getpwnam", lambda user: entry)
    for name in ("setgroups", "setgid", "setuid"):
        monkeypatch.setattr(
            cli_launcher.os, name, lambda value, name=name: calls.append((name, value))
        )

    cli_launcher.drop_privileges("coder")

    assert calls == [("setgroups", []), ("setgid", 10002), ("setuid", 10001)]


async def test_workspace_replaces_stale_dir_and_chowns_to_owner(tmp_path, monkeypatch):
    stale = tmp_path / "t" / "leftover"
    stale.mkdir(parents=True)
    chowned = []
    monkeypatch.setattr(workspace_module.shutil, "chown", lambda p, u, g: chowned.append(Path(p)))
    users = []
    real_git = workspace_module._git

    async def git_as(*args, user=None, **kwargs):
        users.append(user)
        return await real_git(*args, **kwargs)

    monkeypatch.setattr(workspace_module, "_git", git_as)

    workspace = await create_workspace(tmp_path, "t", url=None, ref=None, owner="coder")

    assert not stale.exists()
    assert set(chowned) == {workspace.root, workspace.home, workspace.home / "tmp"}
    assert users and set(users) == {"coder"}
    assert workspace.owner == "coder"


async def test_workspace_clones_and_checks_out_ref(tmp_path, monkeypatch):
    calls = []

    async def fake_git(*args, **kwargs):
        calls.append(args)
        return "abc123\n" if args[0] == "rev-parse" else ""

    monkeypatch.setattr(workspace_module, "_git", fake_git)

    workspace = await create_workspace(tmp_path, "t", url="https://h/r.git", ref="v1")

    assert calls[0][:3] == ("clone", "--quiet", "--")
    assert calls[1] == ("checkout", "--quiet", "--detach", "v1")
    assert workspace.base_commit == "abc123"


async def test_git_timeout_kills_the_process(tmp_path, monkeypatch):
    monkeypatch.setattr(workspace_module, "GIT_TIMEOUT_SECONDS", 0.01)
    monkeypatch.setattr(workspace_module, "_GIT_BASE", ["sh", "-c", "sleep 5", "git"])

    with pytest.raises(WorkspaceError, match="timed out"):
        await workspace_module._git("status", home=tmp_path)


def test_empty_repo_means_scratch_workspace():
    assert validate_repo({}) == (None, None)
    assert validate_repo({"url": "https://h/r", "ref": "main"}) == ("https://h/r", "main")
