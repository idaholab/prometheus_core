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

"""Tests for the scaffolded agent Makefile's platform-network selection.

A stub ``docker`` first on PATH records its arguments, so no daemon is needed.
"""

import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

TEMPLATE = Path(__file__).resolve().parents[1] / "agent_template"

STUB = """#!/bin/sh
echo "$@" >> "$STUB_LOG"
if [ "$1" = "network" ] && [ "$2" = "ls" ]; then
    echo "$STUB_NETWORKS"
fi
exit "${STUB_EXIT:-0}"
"""


def run_validate(tmp_path, dotenv=None, networks="", make_args=(), extra_env=None, goal="validate-network"):
    """Run ``make <goal>`` in a copy of the template and return the result."""
    work = tmp_path / "agent"
    work.mkdir()
    shutil.copy(TEMPLATE / "Makefile", work / "Makefile")
    if dotenv is not None:
        (work / ".env").write_text(dotenv)
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    docker = bin_dir / "docker"
    docker.write_text(STUB)
    docker.chmod(0o755)
    log = tmp_path / "docker.log"
    log.touch()
    env = {
        "PATH": f"{bin_dir}:/usr/bin:/bin",
        "STUB_LOG": str(log),
        "STUB_NETWORKS": networks,
        **(extra_env or {}),
    }
    result = subprocess.run(
        ["make", goal, *make_args],
        cwd=work,
        env=env,
        capture_output=True,
        text=True,
    )
    return result, log.read_text()


@pytest.mark.parametrize(
    ("line", "project"),
    [
        ("PROMETHEUS_PLATFORM_PROJECT=dev", "dev"),
        ('PROMETHEUS_PLATFORM_PROJECT="dev"', "dev"),
        ("PROMETHEUS_PLATFORM_PROJECT='dev'", "dev"),
        ("PROMETHEUS_PLATFORM_PROJECT=dev # second stack", "dev"),
        ('PROMETHEUS_PLATFORM_PROJECT="dev" # second stack', "dev"),
        ("  PROMETHEUS_PLATFORM_PROJECT = dev  ", "dev"),
    ],
)
def test_dotenv_value_reaches_the_network_lookup_as_compose_reads_it(tmp_path, line, project):
    result, _ = run_validate(tmp_path, dotenv=line + "\n", networks=f"{project}_agent-network")
    # The stub lists only "<project>_agent-network", so success means the value
    # was read without its quotes or comment.
    assert result.returncode == 0, result.stdout + result.stderr


def test_default_project_when_unset_or_blank(tmp_path):
    result, _ = run_validate(
        tmp_path, dotenv="PROMETHEUS_PLATFORM_PROJECT=\n", networks="prometheus_platform_agent-network"
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_command_line_beats_dotenv(tmp_path):
    result, _ = run_validate(
        tmp_path,
        dotenv="PROMETHEUS_PLATFORM_PROJECT=fromfile\n",
        networks="fromcli_agent-network",
        make_args=["PROMETHEUS_PLATFORM_PROJECT=fromcli"],
    )
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.parametrize("bad", ["x;echo INJECTED", "a b", "Dev", "-x", "a.b", "$(whoami)", "a|b", "dev*"])
def test_unsafe_project_names_are_rejected_before_docker_runs(tmp_path, bad):
    result, log = run_validate(tmp_path, networks="x_agent-network", make_args=[f"PROMETHEUS_PLATFORM_PROJECT={bad}"])
    assert result.returncode != 0
    assert "must be a Docker Compose project name" in result.stdout + result.stderr
    assert log == ""


def test_network_is_matched_by_exact_name_not_regex(tmp_path):
    # "de" must not match a network called "dev_agent-network", nor "d.v" match "dev".
    result, _ = run_validate(tmp_path, networks="dev_agent-network", make_args=["PROMETHEUS_PLATFORM_PROJECT=de"])
    assert result.returncode != 0
    assert "must be launched first" in result.stdout


def test_docker_failure_is_reported_as_such_not_as_a_missing_platform(tmp_path):
    result, _ = run_validate(tmp_path, extra_env={"STUB_EXIT": "1"})
    out = result.stdout + result.stderr
    assert result.returncode != 0
    assert "Could not list Docker networks" in out
    assert "must be launched first" not in out


@pytest.mark.parametrize("shell", ["/bin/sh", "/bin/bash"])
def test_missing_platform_message_has_real_newlines_under_any_shell(tmp_path, shell):
    result, _ = run_validate(tmp_path, make_args=[f"SHELL={shell}"])
    out = result.stdout
    assert result.returncode != 0
    assert "\\n" not in out
    assert "must be launched first" in out
    assert "(Looking for the Docker network 'prometheus_platform_agent-network'" in out
    assert "make validate-network" in out


def test_missing_platform_message_lists_the_platforms_that_are_running(tmp_path):
    networks = "bridge\nprometheus_dev_agent-network\nother_agent-network\nhost"
    result, _ = run_validate(tmp_path, networks=networks)
    out = result.stdout
    assert result.returncode != 0
    assert "Platforms running now" in out
    assert "  prometheus_dev\n" in out
    assert "  other\n" in out
    assert "bridge" not in out


def test_missing_platform_message_omits_the_list_when_none_are_running(tmp_path):
    result, _ = run_validate(tmp_path, networks="bridge\nhost")
    assert result.returncode != 0
    assert "Platforms running now" not in result.stdout


def test_success_says_which_network_the_agent_joins(tmp_path):
    result, _ = run_validate(
        tmp_path,
        networks="dev_agent-network",
        make_args=["PROMETHEUS_PLATFORM_PROJECT=dev"],
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "Joining the Docker network 'dev_agent-network' (platform project 'dev')." in result.stdout


@pytest.mark.parametrize("goal", ["down", "logs"])
def test_down_and_logs_do_not_need_the_platform_to_be_running(tmp_path, goal):
    result, log = run_validate(tmp_path, goal=goal, make_args=["-n"])
    assert result.returncode == 0, result.stdout + result.stderr
    assert "must be launched first" not in result.stdout
    assert log == ""  # a dry run never asked docker about networks


@pytest.mark.parametrize("goal", ["down", "logs", "up"])
def test_a_half_set_external_mode_still_stops_every_goal(tmp_path, goal):
    result, _ = run_validate(tmp_path, goal=goal, make_args=["-n"], extra_env={"EXTERNAL_AGENT_HOST": "localhost"})
    assert result.returncode != 0
    assert "must be set together" in result.stdout + result.stderr


def _makefile_default():
    match = re.search(r"^PROMETHEUS_PLATFORM_PROJECT := (\S+)$", (TEMPLATE / "Makefile").read_text(), re.M)
    assert match, "the Makefile no longer sets a default project"
    return match.group(1)


def test_makefile_and_compose_agree_on_the_default_project():
    compose = (TEMPLATE / "docker-compose.net_internal.yml").read_text()
    assert f"${{PROMETHEUS_PLATFORM_PROJECT:-{_makefile_default()}}}_agent-network" in compose


def _has_docker_compose():
    if shutil.which("docker") is None:
        return False
    return subprocess.run(["docker", "compose", "version"], capture_output=True).returncode == 0


@pytest.mark.skipif(not _has_docker_compose(), reason="needs the docker CLI with the compose plugin (no daemon)")
@pytest.mark.parametrize(
    ("project", "network"),
    [(None, "prometheus_platform_agent-network"), ("dev", "dev_agent-network")],
)
def test_compose_resolves_the_network_name(tmp_path, project, network):
    work = tmp_path / "agent"
    work.mkdir()
    shutil.copy(TEMPLATE / "docker-compose.net_internal.yml", work)
    # Compose drops a network no service uses, so attach a stub service as agents do.
    (work / "service.yml").write_text("services:\n  agent:\n    image: scratch\n    networks: [agent-network]\n")
    env = {k: v for k, v in os.environ.items() if k != "PROMETHEUS_PLATFORM_PROJECT"}
    if project:
        env["PROMETHEUS_PLATFORM_PROJECT"] = project
    result = subprocess.run(
        [
            "docker",
            "compose",
            "-f",
            "service.yml",
            "-f",
            "docker-compose.net_internal.yml",
            "config",
            "--format",
            "json",
        ],
        cwd=work,
        env=env,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["networks"]["agent-network"]["name"] == network
