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

"""The e2e stack (`make up-e2e`) gets DeepLynx and LLM settings every SDK agent accepts at startup.

.env.example leaves the DEEPLYNX_* credentials and the LLM profile blank, and an agent
can't start without them. The stack sets made-up ones in the Makefile's E2E_STACK, so a
fresh clone's `make up-e2e` comes up. These tests apply E2E_STACK to a Makefile next to
a copy of .env.example, as `up-e2e` does, and run the SDK's own checks on what a recipe
then sees. Nothing here needs Docker.
"""

import os
import re
import shlex
import shutil
import subprocess
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(shutil.which("make") is None, reason="needs GNU make")

DEEPLYNX = ("DEEPLYNX_KEY", "DEEPLYNX_SECRET", "DEEPLYNX_JWT_TOKEN", "DEEPLYNX_ORG_ID", "DEEPLYNX_PROJECT_ID")

# Extra targets for the copied Makefile: the stack's variables, and what a recipe sees under them
PROBE = """\
show-e2e:
\t@printf '%s\\n' '$(E2E_STACK)'
show-env:
\t@env
"""


def clean_env() -> dict[str, str]:
    # Nothing from the developer's shell: DEEPLYNX_*, LOCAL_*, MAKE* or a compose setting
    prefixes = ("DEEPLYNX_", "LLM_", "EMBEDDING_", "LOCAL_", "MAKE", "COMPOSE_")
    return {k: v for k, v in os.environ.items() if not k.startswith(prefixes)}


def make(root: Path, *args: str) -> str:
    result = subprocess.run(
        ["make", "-f", "Makefile", "-f", "probe.mk", "--no-print-directory", *args],
        cwd=root,
        env=clean_env(),
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 0, result.stderr
    return result.stdout


@pytest.fixture
def platform(tmp_path: Path, project_root: Path) -> Path:
    """The Makefile beside a fresh clone's .env: .env.example as shipped, DEEPLYNX_* blank."""
    root = tmp_path / "platform"
    root.mkdir()
    shutil.copy(project_root / "Makefile", root)
    shutil.copy(project_root / ".env.example", root / ".env")
    (root / "probe.mk").write_text(PROBE)
    return root


def stack_args(root: Path, *args: str) -> list[str]:
    """E2E_STACK as the `NAME=value` arguments `up-e2e` hands to the make it starts."""
    return shlex.split(make(root, "show-e2e", "ENV_READY=true", *args))


def recipe_env(root: Path, *args: str) -> dict[str, str]:
    """What the container gets: a variable make exports to the recipe, else the .env line.

    make exports only command-line and environment variables; the ones `include .env` defines
    stay make's own. Compose reads .env itself, and a variable in its shell environment wins
    over that file (checked against `docker compose config`, which these tests don't need).
    """
    lines = make(root, "show-env", "ENV_READY=true", *args).splitlines()
    exported = dict(line.split("=", 1) for line in lines if "=" in line)
    dotenv = dict(
        line.split("=", 1) for line in (root / ".env").read_text().splitlines() if "=" in line and line[0] != "#"
    )
    return {**dotenv, **exported}


def test_a_fresh_clones_blank_deeplynx_settings_fail_the_agents_check(platform):
    """The starting point: with .env as shipped, a recipe sees blank values and the SDK refuses them."""
    from prometheus_api.agent.base import PrometheusAgent

    env = recipe_env(platform)
    assert not any(env.get(name) for name in DEEPLYNX), "the .env copy should leave DEEPLYNX_* blank"
    with pytest.MonkeyPatch.context() as mp:
        for name in DEEPLYNX:
            mp.setenv(name, env.get(name, ""))
        with pytest.raises(RuntimeError, match="Invalid required DeepLynx configuration"):
            PrometheusAgent._validate_deeplynx_configuration()


def test_up_e2e_gives_the_agents_deeplynx_settings_their_startup_check_accepts(platform):
    """E2E_STACK beats the blank .env lines, and the SDK accepts what is left."""
    from prometheus_api.agent.base import PrometheusAgent

    env = recipe_env(platform, *stack_args(platform))
    with pytest.MonkeyPatch.context() as mp:
        for name in DEEPLYNX:
            mp.setenv(name, env.get(name, ""))
        PrometheusAgent._validate_deeplynx_configuration()  # raises on a missing or conflicting value


def test_a_developers_deeplynx_token_stays_out_of_the_e2e_stack(platform):
    """The SDK refuses a token together with a key, so the stack must not pass a real one on."""
    env_file = platform / ".env"
    env_file.write_text(env_file.read_text().replace("DEEPLYNX_JWT_TOKEN=\n", "DEEPLYNX_JWT_TOKEN=real.jwt.token\n"))
    assert "DEEPLYNX_JWT_TOKEN=real.jwt.token" in env_file.read_text()
    assert recipe_env(platform).get("DEEPLYNX_JWT_TOKEN") == "real.jwt.token"
    assert recipe_env(platform, *stack_args(platform)).get("DEEPLYNX_JWT_TOKEN") == ""


def test_the_e2e_stack_does_not_read_a_developers_real_deeplynx_credentials(platform):
    """A real key in .env must not reach a stack that only needs made-up ones."""
    env_file = platform / ".env"
    env_file.write_text(env_file.read_text().replace("DEEPLYNX_KEY=\n", "DEEPLYNX_KEY=my-real-key\n"))
    assert recipe_env(platform).get("DEEPLYNX_KEY") == "my-real-key"
    assert recipe_env(platform, *stack_args(platform)).get("DEEPLYNX_KEY") != "my-real-key"


LLM = ("LLM_CONFIG_PROFILE", "LLM_CONFIG_FILE", "LLM_API_KEY", "EMBEDDING_API_KEY")


def test_up_e2e_gives_the_agents_an_llm_profile_the_sdk_loads(platform):
    """A fresh clone's blank profile is replaced by one the SDK's LLM config accepts, with its key."""
    from prometheus_api.llm_client.config import LLMConfig

    assert not recipe_env(platform).get("LLM_CONFIG_PROFILE"), "the .env copy should leave the profile blank"
    env = recipe_env(platform, *stack_args(platform))
    assert env["LLM_CONFIG_PROFILE"] and env["LLM_API_KEY"]
    config = LLMConfig.from_env(env={name: env.get(name, "") for name in LLM})
    assert config.config_file.stem == env["LLM_CONFIG_PROFILE"]


@pytest.mark.parametrize(
    "real",
    ["LLM_API_KEY=sk-my-real-key", "EMBEDDING_API_KEY=my-real-embedding-key", "LLM_CONFIG_FILE=/my/custom.yaml"],
)
def test_the_e2e_stack_does_not_read_a_developers_real_llm_settings(platform, real):
    """A real key, or a custom config that would replace the stack's profile, stays out of the stack."""
    name, value = real.split("=", 1)
    env_file = platform / ".env"
    env_file.write_text(env_file.read_text().replace(f"\n{name}=\n", f"\n{real}\n", 1))
    assert recipe_env(platform).get(name) == value
    assert recipe_env(platform, *stack_args(platform)).get(name) != value


def test_the_e2e_stack_publishes_its_ports_on_loopback_only(platform):
    """Its admin's password is in the repo, so other machines must not reach its ports.

    Docker Engine's port rules bypass ufw and firewalld, so publishing on 127.0.0.1 is what
    keeps them off the network. Compose reads PUBLISH_ADDR from the recipe's environment.
    """
    assert recipe_env(platform, *stack_args(platform)).get("PUBLISH_ADDR") == "127.0.0.1"
    assert not recipe_env(platform).get("PUBLISH_ADDR"), "a dev stack keeps Docker's default"


# A published port's host side, such as "${PUBLISH_ADDR:+...}${BACKEND_PORT:-8600}:8000"
HOST_PORT = re.compile(r"\$\{(?P<name>[A-Z0-9_]+):-(?P<default>\d+)\}:\d+$")


def host_ports(compose: dict, env: dict[str, str], profile: str | None = None) -> dict[int, str]:
    """The host ports a stack publishes from docker-compose.yml, each with its service.

    `profile` keeps the services that profile starts (no `profiles:` means every
    profile); without one, every service counts, as a dev stack can run either profile.
    """
    ports: dict[int, str] = {}
    for name, service in compose["services"].items():
        if profile and profile not in service.get("profiles", [profile]):
            continue
        for entry in service.get("ports", []):
            match = HOST_PORT.search(str(entry))
            assert match, f"{name} publishes {entry!r}, which has no port variable the e2e stack can set"
            ports[int(env.get(match["name"]) or match["default"])] = name
    return ports


def test_the_e2e_stack_shares_no_host_port_with_a_dev_stack(platform, compose_data):
    """`make up-e2e` runs beside a dev stack, so no port it publishes can be one a dev stack uses.

    A dev stack runs on .env's ports (or the compose defaults), in either profile. The
    e2e stack sets its own in E2E_STACK. A new published port without an e2e value
    fails here, before it fails someone's `make up-e2e`.
    """
    dev = host_ports(compose_data, recipe_env(platform))
    e2e_env = recipe_env(platform, *stack_args(platform))
    e2e = host_ports(compose_data, e2e_env, e2e_env["PROFILE"])
    assert "admin-db" in e2e.values() and "frontend-prod" in e2e.values()
    shared = {port: f"{e2e[port]} (dev: {dev[port]})" for port in e2e.keys() & dev.keys()}
    assert not shared, f"the e2e stack publishes host ports a dev stack uses: {shared}"


@pytest.mark.parametrize(
    ("override", "port", "default"),
    [
        ("E2E_ADMIN_DB_LOCAL_PORT", "ADMIN_DB_LOCAL_PORT", "5442"),
        ("E2E_REDIS_LOCAL_PORT", "REDIS_LOCAL_PORT", "6390"),
        ("E2E_BACKEND_PORT", "BACKEND_PORT", "8610"),
        ("E2E_FRONTEND_PROD_PORT", "FRONTEND_PROD_PORT", "8090"),
    ],
)
def test_each_e2e_port_can_be_moved_when_it_is_taken(platform, override, port, default):
    """Someone whose default e2e port is taken moves it with its E2E_ name.

    The plain name is the dev stack's: up-e2e hands E2E_STACK to its make as arguments,
    and those win over the same name given to up-e2e, so only the E2E_ name gets through.
    """
    assert f"{port}={default}" in stack_args(platform)
    assert f"{port}=15999" in stack_args(platform, f"{override}=15999")
    assert f"{port}={default}" in stack_args(platform, f"{port}=15999"), "the dev stack's name doesn't reach it"
