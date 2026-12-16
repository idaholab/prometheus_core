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


def run_validate(tmp_path, dotenv=None, networks="", make_args=(), extra_env=None):
    """Run ``make validate-network`` in a copy of the template and return the result."""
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
        ["make", "validate-network", *make_args],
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
    result, log = run_validate(
        tmp_path, dotenv=line + "\n", networks=f"{project}_agent-network"
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert f"{project}_agent-network" in log
    assert "#" not in log and '"' not in log and "'" not in log


def test_default_project_when_unset_or_blank(tmp_path):
    result, log = run_validate(
        tmp_path, dotenv="PROMETHEUS_PLATFORM_PROJECT=\n", networks="prometheus_platform_agent-network"
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "prometheus_platform_agent-network" in log


def test_command_line_beats_dotenv(tmp_path):
    result, log = run_validate(
        tmp_path,
        dotenv="PROMETHEUS_PLATFORM_PROJECT=fromfile\n",
        networks="fromcli_agent-network",
        make_args=["PROMETHEUS_PLATFORM_PROJECT=fromcli"],
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "fromcli_agent-network" in log
    assert "fromfile" not in log
