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

"""Static checks that platforms started side by side keep separate session cookies.

Browsers share cookies across ports on one host, so two stacks on localhost need
different ``BACKEND_COOKIE_NAME`` values. The Makefile derives one from a non-default
``COMPOSE_PROJECT_NAME``; these tests read it back from the real Makefile (``make -n -p``,
which starts nothing and prints only the one variable asked for).
"""

import os
import re
import shutil
import subprocess

import pytest
import yaml

DEFAULT_PROJECT = "prometheus_platform"
DEFAULT_COOKIE = "prometheus_session"

pytestmark = pytest.mark.skipif(shutil.which("make") is None, reason="needs make")


def _cookie_name(project_root, project=None, explicit=None) -> str | None:
    """The BACKEND_COOKIE_NAME the Makefile would export, or None if it leaves it unset."""
    # Only what make needs: not the developer's own project, cookie name or env file values.
    env = {"PATH": os.environ["PATH"], "HOME": os.environ.get("HOME", "")}
    if project:
        env["COMPOSE_PROJECT_NAME"] = project
    if explicit:
        env["BACKEND_COOKIE_NAME"] = explicit
    result = subprocess.run(
        ["make", "-n", "-p", "up"],
        cwd=project_root,
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    # Dry run: the variable database is on stdout. Keep only the one variable.
    for line in result.stdout.splitlines():
        match = re.fullmatch(r"BACKEND_COOKIE_NAME :?=\s*(.*)", line)
        if match:
            return match.group(1) or None
    return None


def test_the_e2e_stack_gets_its_own_cookie_name(project_root):
    """up-e2e runs next to a developer's platform on the same host, so it must not share its cookie."""
    stack = re.search(r"^E2E_STACK := COMPOSE_PROJECT_NAME=(\S+)", (project_root / "Makefile").read_text(), re.M)
    assert stack, "the Makefile no longer defines E2E_STACK with a COMPOSE_PROJECT_NAME"
    project = stack.group(1)
    assert project != DEFAULT_PROJECT
    assert _cookie_name(project_root, project=project) == f"{DEFAULT_COOKIE}_{project}"


def test_the_backend_passes_the_cookie_name_through_empty_when_unset(project_root):
    """An unset variable reaches the backend empty, which it reads as 'use config.yml'."""
    compose = yaml.safe_load((project_root / "docker-compose.yml").read_text())
    assert compose["services"]["backend"]["environment"]["BACKEND_COOKIE_NAME"] == "${BACKEND_COOKIE_NAME:-}"


def test_the_one_default_cookie_name_is_the_one_in_config_yml(project_root):
    config = yaml.safe_load((project_root / "backend" / "app" / "config.yml").read_text())
    assert config["cookie-name"] == DEFAULT_COOKIE


def test_the_default_project_keeps_the_default_cookie_name(project_root):
    assert _cookie_name(project_root) is None  # left unset, so the backend uses config.yml


@pytest.mark.parametrize(
    ("project", "explicit", "expected"),
    [
        ("prometheus_dev", None, "prometheus_session_prometheus_dev"),
        ("second-stack", None, "prometheus_session_second-stack"),
        ("prometheus_dev", "mine", "mine"),  # an explicit value always wins
        (None, "mine", "mine"),
    ],
)
def test_another_project_gets_its_own_cookie_name_unless_one_is_set(project_root, project, explicit, expected):
    assert _cookie_name(project_root, project=project, explicit=explicit) == expected
