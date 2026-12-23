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

"""Run the cluster scripts in infrastructure/scripts with fake tools.

cluster-up.sh, cluster-check.sh, check-sse-stream.sh and sync-env-secrets.sh
run directly, and cluster-up.sh once more through ``make cluster-up``. ``make cluster-deploy``
runs too, for the envChecksum it gives helm, which the Tiltfile computes the
same way, and both it and ``make cluster-dev`` for the DeepLynx check they run
first.

Each test runs under every bash on the machine: the one on PATH and /bin/bash.
On macOS /bin/bash is 3.2, the bash that ``#!/usr/bin/env bash`` finds on a Mac
without Homebrew's, and ``bash -n`` passes there for code that then fails to
run: ``${var,,}`` is a "bad substitution", and an empty array is "unbound"
under ``set -u``. CI's "macOS: cluster scripts" job runs this file to catch them.

The fakes log each call, one argument per line after a ``--`` line.
"""

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
import yaml


def _bashes() -> list[str]:
    """The bash on PATH and /bin/bash, once each when they're the same binary."""
    found: dict[str, str] = {}
    for candidate in (shutil.which("bash"), "/bin/bash"):
        if candidate and os.access(candidate, os.X_OK):
            found.setdefault(os.path.realpath(candidate), candidate)
    return list(found.values())


BASHES = _bashes()
pytestmark = pytest.mark.skipif(not BASHES, reason="needs bash")

# Logs its arguments to $FAKE_LOG, then behaves as the script expects. cluster-check's
# port-forward runs in the background, and the Makefile pipes one kubectl into another, so
# two fakes can log at once, and the shell's printf writes a multi-line record one line at a
# time (seen on macOS CI): the records interleave and a record loses its tool name. A lock
# file around the append stops that. It is made with the shell's noclobber redirection
# (O_EXCL), not mkdir: the Rust mkdir on Ubuntu 26.04 (uutils coreutils 0.10) lets several
# concurrent callers succeed on the same new directory, so a mkdir lock held by two fakes
# failed their rmdir. Nothing holds the lock for long, and the fakes release it before
# exec-ing anything that stays up.
LOCK = 'while ! (set -C; : > "$FAKE_LOG.lock") 2>/dev/null; do :; done\n'
UNLOCK = 'rm -f "$FAKE_LOG.lock"\n'
LOG_CALL = LOCK + 'printf "%s\\n" -- "$(basename "$0")" "$@" >> "$FAKE_LOG"\n' + UNLOCK

FAKE_K3D = (
    "#!/bin/sh\n" + LOG_CALL + 'if [ "$1 $2" = "cluster get" ]; then\n'
    '  [ -n "$K3D_SERVERS" ] || exit 1\n'
    '  echo "prometheus $K3D_SERVERS 0/0 true"\n'
    "fi\n"
    "exit 0\n"
)
# Logs the no_proxy settings it got too, and saves what it reads from stdin for
# --data-binary @- in $FAKE_LOG.stdin. By default it fails as off the INL
# network, where the CA download does; check-sse-stream.sh reads $CURL_STATUS
FAKE_CURL = (
    "#!/bin/sh\n"
    'printf "%s\\n" -- curl "no_proxy=$no_proxy" "NO_PROXY=$NO_PROXY" "$@" >> "$FAKE_LOG"\n'
    'case " $* " in *" @- "*) cat >> "$FAKE_LOG.stdin" ;; esac\n'
    'printf "%s" "$CURL_STATUS"\n'
    'exit "${CURL_EXIT:-7}"\n'
)
FAKE_KUBECTL = (
    "#!/bin/sh\n" + LOG_CALL + 'case "$*" in\n'
    # Stays up like a real port-forward, until the script's EXIT trap kills it
    "  *port-forward*) exec sleep 30 ;;\n"
    '  *"get deploy"*) printf "%s" "$DEPLOYED" ;;\n'
    # sync-env-secrets.sh deletes its key files on exit, so keep a copy of
    # each Secret's directory, named after the Secret, next to the log
    '  *"create secret generic"*)\n'
    "    prev=\n"
    "    for a; do\n"
    '      case "$a" in --from-file=*) cp -R "${a#--from-file=}" "$FAKE_LOG.$name" ;; esac\n'
    '      [ "$prev" = generic ] && name="$a"\n'
    '      prev="$a"\n'
    "    done ;;\n"
    "esac\n"
)


def _calls(log: Path, tool: str) -> list[list[str]]:
    """Every logged call to the fake ``tool``, as its list of arguments, oldest first."""
    if not log.exists():
        return []
    calls = [c.strip("\n").split("\n") for c in log.read_text().split("--\n") if c]
    return [c[1:] for c in calls if c[0] == tool]


@pytest.fixture(params=BASHES)
def run_script(request, project_root, tmp_path):
    """A function that runs one script under one bash, with the fakes first on PATH.

    ``run(script, *args, **env)`` returns the finished process; ``run.log``
    is the calls log. ``env`` adds to a clean environment, so the host's
    proxy settings and caches never reach the script.
    """
    bash = request.param
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    fakes = {"k3d": FAKE_K3D, "curl": FAKE_CURL, "kubectl": FAKE_KUBECTL}
    # cluster-check runs python3 twice: -c for a free port (real), and check_platform.py (logged)
    fakes["python3"] = (
        "#!/bin/sh\n"
        # free_port(): the real python3
        f'[ "$1" = -c ] && exec "{sys.executable}" "$@"\n'
        + LOCK
        + 'printf "%s\\n" -- python3 "$@" >> "$FAKE_LOG"\n'
        + UNLOCK
        # The real check_platform.py retries until the port-forward answers.
        # Wait the same way for the background fake kubectl to log it, or the
        # script's EXIT trap can kill it first on a slow machine
        + "i=0\n"
        'while [ "$i" -lt 100 ] && ! grep -q "^port-forward$" "$FAKE_LOG"; do\n'
        "  sleep 0.1\n"
        "  i=$((i + 1))\n"
        "done\n"
    )
    for name, body in fakes.items():
        tool = bin_dir / name
        tool.write_text(body)
        tool.chmod(0o755)
    scripts = Path(project_root).parent / "infrastructure" / "scripts"
    log = tmp_path / "calls.log"

    def run(script: str, *args: str, **env: str) -> subprocess.CompletedProcess[str]:
        # A clean environment: no proxy or cache settings leak in from the host
        base = {
            "PATH": f"{bin_dir}:/usr/bin:/bin",
            "HOME": str(tmp_path),
            "XDG_CACHE_HOME": str(tmp_path / "cache"),
            "FAKE_LOG": str(log),
        }
        return subprocess.run(
            [bash, str(scripts / script), *args],
            env={**base, **env},
            capture_output=True,
            text=True,
            timeout=20,
        )

    run.log = log
    return run


def _k3d_create_args(run) -> list[str]:
    """The arguments of the one ``k3d cluster create`` call, after ``cluster create``."""
    creates = [c for c in _calls(run.log, "k3d") if c[:2] == ["cluster", "create"]]
    assert len(creates) == 1, _calls(run.log, "k3d")
    return creates[0][2:]


def test_cluster_up_creates_the_cluster_without_a_proxy(run_script):
    """With no proxy set, cluster-up creates the cluster from the config alone.

    This is the path that hit ``${var,,}`` on bash 3.2 and stopped with
    "bad substitution". Off the INL network no CA is mounted either.
    """
    result = run_script("cluster-up.sh")
    assert result.returncode == 0, result.stderr
    args = _k3d_create_args(run_script)
    assert args[0] == "--config"
    assert "--env" not in args
    assert "--volume" not in args  # the CA download failed and nothing is cached


def test_cluster_up_passes_a_lowercase_proxy_to_the_node(run_script):
    """A lowercase https_proxy reaches the node as HTTPS_PROXY, with NO_PROXY.

    The lowercase lookup is the line that used ``${var,,}``. The host's
    no_proxy comes first in NO_PROXY, followed by the in-cluster addresses,
    and the unset HTTP_PROXY isn't passed at all.
    """
    result = run_script("cluster-up.sh", https_proxy="http://proxy.example:8080", no_proxy="corp.example")
    assert result.returncode == 0, result.stderr
    envs = [a for p, a in zip(*[iter(_k3d_create_args(run_script)[2:])] * 2) if p == "--env"]
    assert "HTTPS_PROXY=http://proxy.example:8080@server:*" in envs
    assert not any(e.startswith("HTTP_PROXY=") for e in envs)
    no_proxy = [e for e in envs if e.startswith("NO_PROXY=")]
    assert len(no_proxy) == 1
    assert no_proxy[0].startswith("NO_PROXY=corp.example,localhost,")


def test_cluster_up_leaves_a_running_cluster_alone(run_script):
    """When every server is up, cluster-up only looks at the cluster and exits."""
    result = run_script("cluster-up.sh", K3D_SERVERS="1/1")
    assert result.returncode == 0, result.stderr
    assert "already running" in result.stdout
    assert not [c for c in _calls(run_script.log, "k3d") if c[:2] != ["cluster", "get"]]


def test_cluster_up_starts_a_stopped_cluster(run_script):
    """When the cluster exists but its servers are down, cluster-up starts it."""
    result = run_script("cluster-up.sh", K3D_SERVERS="0/1")
    assert result.returncode == 0, result.stderr
    assert ["cluster", "start", "prometheus"] in _calls(run_script.log, "k3d")


def test_k3d_cluster_listens_on_loopback_only(project_root):
    """The registry and the ingress are published on 127.0.0.1 only.

    The registry takes pushes with no auth, and pods run its images with the
    backend's keys; the ingress serves the first-admin bootstrap. On 0.0.0.0
    anyone on the LAN could reach both. CI's k3d job checks the running cluster.
    """
    config = yaml.safe_load((Path(project_root).parent / "infrastructure" / "local" / "k3d-config.yaml").read_text())
    assert config["registries"]["create"]["host"] == "127.0.0.1"
    assert config["ports"]
    for mapping in config["ports"]:
        assert mapping["port"].startswith("127.0.0.1:"), mapping


def _check_platform_args(run) -> list[str]:
    """The arguments cluster-check gave check_platform.py, after the script path."""
    calls = _calls(run.log, "python3")
    assert len(calls) == 1, calls
    assert calls[0][1].endswith("check_platform.py")
    return calls[0][2:]


def test_cluster_check_with_no_agents_deployed(run_script):
    """With none of the given agents deployed, check_platform.py gets no agent directories.

    The empty ``agent_dirs`` array was "unbound" under ``set -u`` on bash 3.2.
    Also checks that the exit trap kills the port-forward: the fake one sleeps
    for 30 seconds and holds stderr open, so a missed kill hits the timeout.
    """
    result = run_script(
        "cluster-check.sh",
        "k3d-prometheus",
        "prometheus",
        "5",
        "agents/thermal-agent",
        DEPLOYED="backend frontend",
    )
    assert result.returncode == 0, result.stderr
    args = _check_platform_args(run_script)
    assert args[:2] == ["--timeout", "5"]
    assert args[-2:] == ["--frontend-port", "8080"]  # no agent directories after it


def test_cluster_check_passes_only_the_deployed_agents(run_script):
    """Only the agents with a deployment reach check_platform.py, in the order given.

    material-data-agent counts as deployed through its data-agent deployment,
    thermal-agent isn't deployed, and only the backend is port-forwarded.
    """
    result = run_script(
        "cluster-check.sh",
        "k3d-prometheus",
        "prometheus",
        "5",
        "agents/client-agent",
        "agents/material-data-agent",
        "agents/thermal-agent",
        DEPLOYED="backend frontend client-agent data-agent",
    )
    assert result.returncode == 0, result.stderr
    args = _check_platform_args(run_script)
    assert args[-2:] == ["agents/client-agent", "agents/material-data-agent"]
    forwards = [c for c in _calls(run_script.log, "kubectl") if "port-forward" in c]
    # The whole log in the message: when this fails on a slow CI runner, it shows whether the
    # port-forward was never logged, was logged torn, or was logged under another tool name
    log = run_script.log.read_text() if run_script.log.exists() else "<no log>"
    assert len(forwards) == 1, f"calls log:\n{log}\nstderr:\n{result.stderr}"
    assert forwards[0][-2] == "svc/backend", log


@pytest.mark.parametrize(
    ("env", "expected"),
    [
        ({}, "localhost,127.0.0.1"),
        (
            {"no_proxy": "corp.example", "NO_PROXY": "other.example"},
            "localhost,127.0.0.1,corp.example,other.example",
        ),
    ],
)
def test_sse_check_never_sends_localhost_through_a_proxy(run_script, env, expected):
    """curl gets localhost in both no_proxy and NO_PROXY, after what was there.

    Without it, curl sends http://localhost:8080 through http_proxy, login
    included. The fake curl answers the bootstrap with 409, so the script
    stops after that one call.
    """
    result = run_script(
        "check-sse-stream.sh",
        http_proxy="http://user:pw@proxy.example:8080",
        CURL_STATUS="409",
        CURL_EXIT="0",
        **env,
    )
    assert result.returncode == 1
    assert "already set up" in result.stderr
    (call,) = _calls(run_script.log, "curl")
    assert call[:2] == [f"no_proxy={expected}", f"NO_PROXY={expected}"]


@pytest.mark.parametrize(
    ("env", "password"),
    [
        ({"SSE_CHECK_USERNAME": "alice", "SSE_CHECK_PASSWORD": "pa55word"}, "pa55word"),
        # Bootstrap with a password the script makes up
        ({}, "smoke-check-"),
    ],
    ids=["login", "bootstrap"],
)
def test_sse_check_sends_the_password_on_stdin(run_script, env, password):
    """The login body reaches curl on stdin, so the password is in no argument.

    It was ``-d "$body"``, where ps showed it to every user on the machine.
    The fake curl answers 401 or 409, so the script stops after the POST.
    """
    result = run_script("check-sse-stream.sh", CURL_STATUS="401" if env else "409", CURL_EXIT="0", **env)
    assert result.returncode == 1
    (call,) = _calls(run_script.log, "curl")
    assert not [arg for arg in call if password in arg]
    assert call[call.index("--data-binary") + 1] == "@-"
    body = json.loads(Path(f"{run_script.log}.stdin").read_text())
    assert body["password"].startswith(password)
    assert body["username"] == env.get("SSE_CHECK_USERNAME", "smoke-check")


# One .env line each, and the value Compose reads from it. The Compose test
# below checks the values against docker compose where it's installed. The key
# is one the agents read, since sync-env-secrets.sh copies no other
ENV_LINES = {
    "unquoted": ("DEEPLYNX_ORG_ID=x", "x"),
    "comment after a value": ("DEEPLYNX_ORG_ID=x # note", "x"),
    "comment after two spaces": ("DEEPLYNX_ORG_ID=x  # note", "x"),
    "hash with no space before it": ("DEEPLYNX_ORG_ID=x#y", "x#y"),
    "hash after a tab": ("DEEPLYNX_ORG_ID=x\t# note", "x\t# note"),
    "value that starts with a hash": ("DEEPLYNX_ORG_ID=#x", "#x"),
    "comment after double quotes": ('DEEPLYNX_ORG_ID="x" # note', "x"),
    "comment after single quotes": ("DEEPLYNX_ORG_ID='x' # note", "x"),
    "hash inside quotes": ('DEEPLYNX_ORG_ID="a # b"', "a # b"),
    "other quote inside quotes": ("DEEPLYNX_ORG_ID='a\"b'", 'a"b'),
    "export": ("export DEEPLYNX_ORG_ID=x", "x"),
    "export with two spaces": ("export  DEEPLYNX_ORG_ID=x", "x"),
    "indented": ("  DEEPLYNX_ORG_ID=x", "x"),
    "spaces around the =": ("DEEPLYNX_ORG_ID = x", "x"),
    "spaces after the value": ("DEEPLYNX_ORG_ID=x   ", "x"),
    "spaces inside the value": ("DEEPLYNX_ORG_ID=a  b", "a  b"),
    "CRLF after quotes": ('DEEPLYNX_ORG_ID="x"\r', "x"),
    # Inside double quotes Compose expands these escapes, and only these
    "newline escape in double quotes": ('DEEPLYNX_ORG_ID="a\\nb"', "a\nb"),
    "tab and carriage return escapes": ('DEEPLYNX_ORG_ID="a\\tb\\rc"', "a\tb\rc"),
    "escaped backslash before n": ('DEEPLYNX_ORG_ID="a\\\\nb"', "a\\nb"),
    "escaped double quote": ('DEEPLYNX_ORG_ID="a\\"b"', 'a"b'),
    "escaped dollar": ('DEEPLYNX_ORG_ID="a\\$b"', "a$b"),
    "other escape kept": ('DEEPLYNX_ORG_ID="a\\xb\\\'c"', "a\\xb\\'c"),
    "no escapes in single quotes": ("DEEPLYNX_ORG_ID='a\\nb'", "a\\nb"),
    "no escapes unquoted": ("DEEPLYNX_ORG_ID=a\\nb", "a\\nb"),
}


def _synced(run_script, env_lines: str) -> dict[str, dict[str, str]]:
    """Run sync-env-secrets.sh on ``env_lines``; each Secret's keys and values as kubectl got them."""
    env_file = run_script.log.parent / "test.env"
    env_file.write_text(env_lines)
    result = run_script("sync-env-secrets.sh", str(env_file), "k3d-test", "prometheus")
    assert result.returncode == 0, result.stderr
    # Bytes, not read_text(), which would turn a \r in a value into \n
    return {
        name: {f.name: f.read_bytes().decode() for f in Path(f"{run_script.log}.{name}").iterdir()}
        for name in ("prometheus-env", "prometheus-env-private")
    }


@pytest.mark.parametrize(("line", "value"), ENV_LINES.values(), ids=ENV_LINES.keys())
def test_sync_env_secrets_reads_a_line_as_compose_does(run_script, line, value):
    """The shared Secret gets the value Compose reads from the line.

    kubectl copies each value as it is, so the script has to do what Compose
    does first: ``K=x # note`` reached the pods as ``x # note``, ``export K=x``
    didn't reach them at all, and ``K="a\\nb"`` kept its backslash.
    """
    assert _synced(run_script, line + "\n")["prometheus-env"] == {"DEEPLYNX_ORG_ID": value}


def test_sync_env_secrets_keeps_an_exported_private_key_private(run_script):
    """``export`` and a comment don't change which Secret a private key goes to."""
    secrets = _synced(run_script, "export BACKEND_JWT_SECRET=s3cret # note\nDEEPLYNX_ORG_ID=x\n")
    assert secrets["prometheus-env-private"] == {"BACKEND_JWT_SECRET": "s3cret"}
    assert secrets["prometheus-env"] == {"DEEPLYNX_ORG_ID": "x"}


def test_sync_env_secrets_passes_a_keygen_keypair_on_as_pem(run_script):
    """The .env lines prometheus-identity-keygen prints reach the pods as keys that load.

    keygen writes each PEM on one line, double-quoted, with \\n for each newline.
    Compose expands those; the script used to only strip the quotes, so the
    backend got the literal \\n and load_pem_private_key refused the key.
    """
    from cryptography.hazmat.primitives.serialization import load_pem_private_key, load_pem_public_key
    from prometheus_api.agent.identity_keygen import _env_escaped, generate_keypair

    private_pem, public_pem = generate_keypair(key_size=2048)
    secrets = _synced(
        run_script,
        f"USER_IDENTITY_PRIVATE_KEY={_env_escaped(private_pem)}\nUSER_IDENTITY_PUBLIC_KEY={_env_escaped(public_pem)}\n",
    )
    private = secrets["prometheus-env-private"]["USER_IDENTITY_PRIVATE_KEY"]
    public = secrets["prometheus-env"]["USER_IDENTITY_PUBLIC_KEY"]
    # Exactly the PEMs keygen made, final newline included
    assert (private, public) == (private_pem, public_pem)
    load_pem_private_key(private.encode(), password=None)
    load_pem_public_key(public.encode())


# Variables Compose gives an agent from .env that the chart sets in the pod
# itself, so the shared Secret leaves them out (explicit env wins over envFrom
# anyway). Besides these, each agent's helm-values.yaml `env` (see _chart_env)
CHART_SETS = {"REGISTRY_URL", "REDIS_URL", "JWKS_URL"}


def _compose_agent_env(project_root: Path) -> set[str]:
    """The .env variables Compose reads into an agent's environment.

    The client-agent's environment, which merges x-common-env, and every
    agent's own docker-compose.yml. Build args and ports don't count: they
    never reach a running container.
    """
    root = yaml.safe_load((project_root / "docker-compose.yml").read_text())
    environments = [root["services"]["client-agent"]["environment"]]
    for path in sorted((project_root / "agents").glob("**/docker-compose.yml")):
        for service in yaml.safe_load(path.read_text())["services"].values():
            environments.append(service.get("environment", {}))
    names: set[str] = set()
    for environment in environments:
        values = environment.values() if isinstance(environment, dict) else environment
        for value in values:
            names.update(re.findall(r"\$\{([A-Z_][A-Z0-9_]*)", str(value)))
    return names


def _chart_env(project_root: Path) -> set[str]:
    """The variables some agent's helm-values.yaml sets with `env`."""
    names: set[str] = set()
    for path in (project_root / "agents").glob("**/helm-values.yaml"):
        for agent in yaml.safe_load(path.read_text())["agents"].values():
            names.update(agent.get("env", {}))
    return names


def test_sync_env_secrets_shares_only_what_compose_gives_the_agents(run_script, project_root):
    """The shared Secret holds the keys Compose gives the agents from .env, and no other.

    Every agent loads the shared Secret with envFrom. When it took every .env
    key but the private ones, each agent could read the local DeepLynx's
    secrets, the proxy with its credentials and ADMIN_DATABASE_URL, none of
    which Compose gives an agent. The .env here sets every key .env.example
    names, commented out or not, and every key Compose reads for an agent.
    """
    example = (project_root / ".env.example").read_text()
    in_example = set(re.findall(r"^#?\s*([A-Z][A-Z0-9_]*)=", example, re.MULTILINE))
    agent_env = _compose_agent_env(project_root)
    private = {"BACKEND_JWT_SECRET", "USER_IDENTITY_PRIVATE_KEY", "ADMIN_DB_ENCRYPTION_KEY", "ADMIN_DB_PASSWORD"}
    given = in_example | agent_env | private | {"ADMIN_DATABASE_URL"}
    secrets = _synced(run_script, "".join(f"{key}=value-of-{key}\n" for key in sorted(given)))

    shared = set(secrets["prometheus-env"])
    assert shared == agent_env - CHART_SETS - _chart_env(project_root)
    assert set(secrets["prometheus-env-private"]) == private
    leaked = {"DEEPLYNX_DB_PASSWORD", "DEEPLYNX_JWT_SECRET", "DEEPLYNX_ENCRYPTION_KEY", "HTTPS_PROXY", "HTTP_PROXY"}
    assert leaked <= given
    assert not (leaked | {"ADMIN_DATABASE_URL"} | private) & shared


DEEPLYNX_IDS = "DEEPLYNX_ORG_ID=1\nDEEPLYNX_PROJECT_ID=2\n"
NEED_A_CREDENTIAL = "Set DEEPLYNX_JWT_TOKEN, or both DEEPLYNX_KEY and DEEPLYNX_SECRET."

# An .env, and the lines --check asks for; none when it passes
DEEPLYNX_CHECKS = {
    "key and secret": ("DEEPLYNX_KEY=k\nDEEPLYNX_SECRET=s\n" + DEEPLYNX_IDS, []),
    "jwt": ('DEEPLYNX_JWT_TOKEN="t" # note\n' + DEEPLYNX_IDS, []),
    "nothing set": ("LOCAL_SDK=true\n", [NEED_A_CREDENTIAL, "Set DEEPLYNX_ORG_ID.", "Set DEEPLYNX_PROJECT_ID."]),
    "key with no secret": ("DEEPLYNX_KEY=k\n" + DEEPLYNX_IDS, [NEED_A_CREDENTIAL]),
    "jwt and a secret": (
        "DEEPLYNX_JWT_TOKEN=t\nDEEPLYNX_SECRET=s\n" + DEEPLYNX_IDS,
        ["Set DEEPLYNX_JWT_TOKEN or DEEPLYNX_KEY and DEEPLYNX_SECRET, not both."],
    ),
    # The SDK strips the value, so spaces are as good as blank
    "jwt of only spaces": ('DEEPLYNX_JWT_TOKEN="  "\n' + DEEPLYNX_IDS, [NEED_A_CREDENTIAL]),
    "no project": ("DEEPLYNX_JWT_TOKEN=t\nDEEPLYNX_ORG_ID=1\n", ["Set DEEPLYNX_PROJECT_ID."]),
    "an exported org": ("DEEPLYNX_JWT_TOKEN=t\nexport DEEPLYNX_ORG_ID=1\nDEEPLYNX_PROJECT_ID=2\n", []),
}


@pytest.mark.parametrize(("env_lines", "asks"), DEEPLYNX_CHECKS.values(), ids=DEEPLYNX_CHECKS.keys())
def test_sync_env_secrets_check_asks_for_the_deeplynx_settings(run_script, env_lines, asks):
    """--check passes only the DeepLynx settings the SDK accepts, says what to set otherwise, and runs no kubectl.

    The cluster never starts DeepLynx, so a fresh .env reached the pods with
    blank credentials, every agent refused to start, and cluster-deploy sat in
    helm's 10-minute --wait.
    """
    env_file = run_script.log.parent / "test.env"
    env_file.write_text(env_lines)
    result = run_script("sync-env-secrets.sh", "--check", str(env_file))
    assert result.returncode == (1 if asks else 0), result.stderr
    asked = [line.strip() for line in result.stderr.splitlines() if line.strip().startswith("Set ")]
    assert asked == asks
    if asks:
        assert "The cluster doesn't run DeepLynx" in result.stderr
    assert _calls(run_script.log, "kubectl") == []


def test_sync_env_secrets_check_fails_a_fresh_env(run_script, project_root):
    """A .env copied from .env.example, which leaves the credentials blank, fails the check."""
    result = run_script("sync-env-secrets.sh", "--check", str(Path(project_root) / ".env.example"))
    assert result.returncode == 1
    assert NEED_A_CREDENTIAL in result.stderr


def _has_compose() -> bool:
    """Whether ``docker compose`` runs here; ``config`` needs no daemon."""
    if shutil.which("docker") is None:
        return False
    return subprocess.run(["docker", "compose", "version"], capture_output=True).returncode == 0


@pytest.mark.skipif(not _has_compose(), reason="needs docker compose")
@pytest.mark.parametrize(("line", "value"), ENV_LINES.values(), ids=ENV_LINES.keys())
def test_compose_reads_the_line_as_the_table_says(tmp_path, line, value):
    """``docker compose config`` reads each ENV_LINES line as the value the table gives.

    This is what makes the sync test above a check against Compose, not
    against what someone thought Compose does.
    """
    (tmp_path / ".env").write_text(line + "\n")
    (tmp_path / "compose.yml").write_text(
        'services:\n  s:\n    image: alpine\n    environment:\n      DEEPLYNX_ORG_ID: "${DEEPLYNX_ORG_ID-unset}"\n'
    )
    env = {k: v for k, v in os.environ.items() if k != "DEEPLYNX_ORG_ID" and not k.startswith("COMPOSE_")}
    result = subprocess.run(
        ["docker", "compose", "--project-directory", str(tmp_path), "config", "--format", "json"],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode == 0, result.stderr
    # config writes a literal $ as $$, so that it reads back the same
    assert json.loads(result.stdout)["services"]["s"]["environment"]["DEEPLYNX_ORG_ID"].replace("$$", "$") == value


# Logs its arguments and exits with $SYNC_EXIT, so a test can fail the DeepLynx check
FAKE_SYNC = "#!/bin/sh\n" + LOG_CALL + 'exit "${SYNC_EXIT:-0}"\n'

FAKE_SCRIPT = """#!/bin/sh
# One argument per proxy variable; their values hold no spaces
printf '%s\\n' -- "$(basename "$0")" $(env | grep -i '^[a-z_]*_proxy=' | sort) >> "$FAKE_LOG"
"""


@pytest.fixture
def make_cluster_up(project_root, tmp_path):
    """A function that runs ``make cluster-up`` (or cluster-dev) in a copy of platform/, with fakes.

    The Makefile is copied next to an .env holding ``env_file``. The fake
    check-local-prereqs.sh, cluster-up.sh and tilt log the proxy variables
    they were given, and check-local-prereqs.sh exits with $PREREQS_EXIT. k3d
    logs its arguments and exits with $K3D_EXIT, so by default it finds a
    cluster. The fake sync-env-secrets.sh logs its arguments and exits with
    $SYNC_EXIT. Each exit status is 0 by default. ``run(env_file, target, **env)``
    returns the finished make (target defaults to cluster-up); ``run.log`` is
    the log.
    """
    if shutil.which("make") is None:
        pytest.skip("needs make")
    platform = tmp_path / "platform"
    platform.mkdir()
    shutil.copy(Path(project_root) / "Makefile", platform)
    scripts = tmp_path / "infrastructure" / "scripts"
    scripts.mkdir(parents=True)
    (scripts / "check-local-prereqs.sh").write_text(FAKE_SCRIPT + 'exit "${PREREQS_EXIT:-0}"\n')
    (scripts / "cluster-up.sh").write_text(FAKE_SCRIPT)
    for name in ("check-local-prereqs.sh", "cluster-up.sh"):
        (scripts / name).chmod(0o755)
    (scripts / "sync-env-secrets.sh").write_text(FAKE_SYNC)
    (scripts / "sync-env-secrets.sh").chmod(0o755)
    # cluster-dev runs the .env rule, which runs init_env.py
    (platform / "scripts").mkdir()
    (platform / "scripts" / "init_env.py").write_text("")
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    for name, body in {"tilt": FAKE_SCRIPT, "k3d": "#!/bin/sh\n" + LOG_CALL + 'exit "${K3D_EXIT:-0}"\n'}.items():
        (bin_dir / name).write_text(body)
        (bin_dir / name).chmod(0o755)
    log = tmp_path / "calls.log"

    def run(env_file: str, target: str = "cluster-up", **env: str) -> subprocess.CompletedProcess[str]:
        (platform / ".env").write_text(env_file)
        # No proxy or make settings from the host
        clean = {k: v for k, v in os.environ.items() if not re.match(r"(?i).*_proxy$|MAKE", k)}
        clean["PATH"] = f"{bin_dir}:{clean['PATH']}"
        return subprocess.run(
            ["make", target],
            cwd=platform,
            env={**clean, "FAKE_LOG": str(log), **env},
            capture_output=True,
            text=True,
            timeout=60,
        )

    run.log = log
    return run


def test_make_cluster_up_passes_the_env_file_proxy(make_cluster_up):
    """A proxy set only in .env reaches cluster-up.sh, without make printing it.

    Make reads .env but doesn't export it, so before the recipe passed them on,
    cluster-up.sh never saw them and the k3d node had no proxy.
    """
    result = make_cluster_up("HTTPS_PROXY=http://user:pw@proxy.example:8080\nNO_PROXY=corp.example\n")
    assert result.returncode == 0, result.stderr
    (call,) = _calls(make_cluster_up.log, "cluster-up.sh")
    assert "HTTPS_PROXY=http://user:pw@proxy.example:8080" in call
    assert "NO_PROXY=corp.example" in call
    assert "pw@" not in result.stdout + result.stderr


def test_make_cluster_up_keeps_the_shell_proxy(make_cluster_up):
    """With no proxy in .env, the one set in the shell still reaches cluster-up.sh."""
    result = make_cluster_up("LOCAL_SDK=true\n", HTTP_PROXY="http://proxy.example:3128")
    assert result.returncode == 0, result.stderr
    (call,) = _calls(make_cluster_up.log, "cluster-up.sh")
    assert "HTTP_PROXY=http://proxy.example:3128" in call


def test_make_cluster_dev_passes_the_proxy_without_printing_it(make_cluster_up):
    """Tilt gets the .env proxy, and make doesn't echo the line that holds it.

    The recipe line had no @, so make printed HTTPS_PROXY with its password
    before running tilt.
    """
    result = make_cluster_up("HTTPS_PROXY=http://user:pw@proxy.example:8080\n", "cluster-dev")
    assert result.returncode == 0, result.stderr
    (call,) = _calls(make_cluster_up.log, "tilt")
    assert "HTTPS_PROXY=http://user:pw@proxy.example:8080" in call
    assert "pw@" not in result.stdout + result.stderr


def _tools_in_order(log: Path) -> list[str]:
    """The fakes that ran, by name, oldest first."""
    return [c.split("\n")[0] for c in log.read_text().split("--\n") if c] if log.exists() else []


@pytest.mark.parametrize("check_passes", [True, False])
def test_make_cluster_dev_checks_deeplynx_before_the_base_image(make_cluster_up, tmp_path, check_passes):
    """cluster-dev runs the DeepLynx check first, and a failing one stops it before the SDK build and Tilt.

    With blank credentials it built the SDK base image, minutes of work, and
    then started Tilt, where every agent pod crash-looped.
    """
    sdk = tmp_path / "sdk"
    sdk.mkdir()
    (sdk / "Makefile").write_text("build-local:\n\t@printf '%s\\n' -- sdk-build-local >> \"$$FAKE_LOG\"\n")
    result = make_cluster_up("LOCAL_SDK=true\n", "cluster-dev", SYNC_EXIT="0" if check_passes else "1")
    assert (result.returncode == 0) == check_passes, result.stderr
    assert _calls(make_cluster_up.log, "sync-env-secrets.sh") == [["--check", ".env"]]
    ran = [t for t in _tools_in_order(make_cluster_up.log) if t in ("sync-env-secrets.sh", "sdk-build-local", "tilt")]
    assert ran == (["sync-env-secrets.sh", "sdk-build-local", "tilt"] if check_passes else ["sync-env-secrets.sh"])


# The preflight's tool and cluster checks, the DeepLynx check, then the base
# image, whose own prerequisite checks Docker again (--compose), then Tilt
CLUSTER_DEV_STEPS = [
    "check-local-prereqs.sh",
    "k3d",
    "sync-env-secrets.sh",
    "check-local-prereqs.sh",
    "sdk-build-local",
    "tilt",
]


@pytest.mark.parametrize(
    ("env", "ran"),
    [
        ({}, CLUSTER_DEV_STEPS),
        ({"PREREQS_EXIT": "1"}, ["check-local-prereqs.sh"]),
        ({"K3D_EXIT": "1"}, ["check-local-prereqs.sh", "k3d"]),
    ],
    ids=["all there", "a tool missing", "no cluster"],
)
def test_make_cluster_dev_checks_tools_and_cluster_before_the_base_image(make_cluster_up, tmp_path, env, ran):
    """cluster-dev checks its tools and the cluster first, and stops before the SDK build without either.

    The checks were in the recipe, after the base image prerequisite, so with
    no Tilt or no cluster it first spent minutes building the SDK image.
    """
    sdk = tmp_path / "sdk"
    sdk.mkdir()
    (sdk / "Makefile").write_text("build-local:\n\t@printf '%s\\n' -- sdk-build-local >> \"$$FAKE_LOG\"\n")
    result = make_cluster_up("LOCAL_SDK=true\n", "cluster-dev", **env)
    assert (result.returncode == 0) == (ran == CLUSTER_DEV_STEPS), result.stderr
    assert [t for t in _tools_in_order(make_cluster_up.log) if t in CLUSTER_DEV_STEPS] == ran
    if "K3D_EXIT" in env:
        assert "Run make cluster-up first" in result.stderr


def test_tilt_checks_deeplynx_before_it_syncs_the_secrets(project_root):
    """Tilt's secrets step runs the check first, so an .env edited while Tilt runs is checked too."""
    tiltfile = (Path(project_root) / "Tiltfile").read_text()
    check = tiltfile.index("sync-env-secrets.sh --check .env && ")
    assert check < tiltfile.index("sync-env-secrets.sh .env %s %s")


def test_tilt_keeps_the_proxy_out_of_the_build_command(project_root):
    """The backend's docker build names the proxy variables and takes their values from the environment.

    The command had the values in it, so a proxy password showed in Tilt's
    log when the build failed, and in ps while it ran. Tilt isn't installed in
    CI, so this evaluates the Tiltfile's own expression; Starlark's list
    comprehensions and % formatting are Python's.
    """
    tiltfile = (Path(project_root) / "Tiltfile").read_text()
    (line,) = [line for line in tiltfile.splitlines() if line.startswith("proxy_flags = ")]
    proxy_args = {"HTTP_PROXY": "", "HTTPS_PROXY": "http://user:pw@proxy.example:8080", "NO_PROXY": "corp.example"}
    flags = eval(line.partition("=")[2], {}, {"proxy_args": proxy_args})  # noqa: S307 - our own Tiltfile
    assert flags.split() == ["--build-arg", "HTTPS_PROXY", "--build-arg", "NO_PROXY"]
    # The backend build is the command that uses them
    assert "-f backend/Dockerfile %s ' % proxy_flags" in tiltfile


ENV_FILE = "LOCAL_SDK=true\nAGENT_SECRET=s3cret\n"

# Missing, as on macOS before 15 and on minimal Linux: the shell's exit status
# for a command it can't find, and no output
FAKE_MISSING = "#!/bin/sh\nexit 127\n"


@pytest.fixture
def make_cluster_deploy(project_root, tmp_path):
    """A function that runs ``make cluster-deploy CHECK=false`` in a copy of platform/, with fakes.

    The Makefile is copied next to an .env holding ENV_FILE and a no-op
    scripts/init_env.py. check-local-prereqs.sh is a no-op, sync-env-secrets.sh
    is FAKE_SYNC, helm and kubectl only log their calls, and sha256sum is
    missing. ``run(*make_args, python3_hash=True, **env)`` returns the finished
    make; with python3_hash=False, python3 fails for ``-c``, as the hash runs
    it. ``run.log`` is the calls log.
    """
    if shutil.which("make") is None:
        pytest.skip("needs make")
    platform = tmp_path / "platform"
    (platform / "scripts").mkdir(parents=True)
    shutil.copy(Path(project_root) / "Makefile", platform)
    (platform / "scripts" / "init_env.py").write_text("")
    (platform / ".env").write_text(ENV_FILE)
    scripts = tmp_path / "infrastructure" / "scripts"
    scripts.mkdir(parents=True)
    (scripts / "check-local-prereqs.sh").write_text("#!/bin/sh\n")
    (scripts / "check-local-prereqs.sh").chmod(0o755)
    (scripts / "sync-env-secrets.sh").write_text(FAKE_SYNC)
    (scripts / "sync-env-secrets.sh").chmod(0o755)
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    fakes = {"helm": "#!/bin/sh\n" + LOG_CALL, "kubectl": "#!/bin/sh\n" + LOG_CALL, "sha256sum": FAKE_MISSING}
    for name, body in fakes.items():
        (bin_dir / name).write_text(body)
        (bin_dir / name).chmod(0o755)
    log = tmp_path / "calls.log"

    def run(*make_args: str, python3_hash: bool = True, **env: str) -> subprocess.CompletedProcess[str]:
        fail_hash = "" if python3_hash else '[ "$1" = -c ] && exit 1\n'
        python3 = bin_dir / "python3"
        python3.write_text(f'#!/bin/sh\n{fail_hash}exec "{sys.executable}" "$@"\n')
        python3.chmod(0o755)
        clean = {k: v for k, v in os.environ.items() if not k.startswith("MAKE")}
        return subprocess.run(
            ["make", "cluster-deploy", "CHECK=false", *make_args],
            cwd=platform,
            env={**clean, "PATH": f"{bin_dir}:{os.environ['PATH']}", "FAKE_LOG": str(log), **env},
            capture_output=True,
            text=True,
            timeout=60,
        )

    run.log = log
    return run


def test_make_cluster_deploy_hashes_env_without_sha256sum(make_cluster_deploy):
    """envChecksum is the first 16 hex digits of .env's SHA-256, with no sha256sum on PATH.

    It was ``$(sha256sum .env | cut -c1-16)``: with sha256sum missing the pipe
    still exited 0, so helm got an empty envChecksum and pods stopped
    restarting when .env changed.
    """
    result = make_cluster_deploy()
    assert result.returncode == 0, result.stderr
    (call,) = _calls(make_cluster_deploy.log, "helm")
    expected = hashlib.sha256(ENV_FILE.encode()).hexdigest()[:16]
    assert call[call.index("--set-string") + 1] == f"envChecksum={expected}"


def test_make_cluster_deploy_stops_when_the_hash_fails(make_cluster_deploy):
    """A hash that fails stops make before helm runs, instead of deploying with no envChecksum."""
    result = make_cluster_deploy(python3_hash=False)
    assert result.returncode != 0
    assert _calls(make_cluster_deploy.log, "helm") == []


@pytest.mark.parametrize("mode", ["generated", "existing"])
def test_make_cluster_deploy_refuses_another_secrets_mode(make_cluster_deploy, mode):
    """cluster-deploy syncs .env into the Secrets, so it can't run the chart's other secrets modes.

    In generated mode helm refused to take over the Secrets the sync had just made,
    after the namespace and the sync had already run.
    """
    result = make_cluster_deploy(f"HELM_ARGS=--set secrets.mode={mode}")
    assert result.returncode != 0
    assert "can't take secrets.mode in HELM_ARGS" in result.stderr
    assert _calls(make_cluster_deploy.log, "kubectl") == []
    assert _calls(make_cluster_deploy.log, "helm") == []


def test_make_cluster_deploy_stops_when_the_deeplynx_check_fails(make_cluster_deploy):
    """A failing DeepLynx check stops cluster-deploy before it touches the cluster.

    It used to make the namespace and the Secrets and then wait 10 minutes for
    agents that refused to start without DeepLynx credentials.
    """
    result = make_cluster_deploy(SYNC_EXIT="1")
    assert result.returncode != 0
    assert _calls(make_cluster_deploy.log, "sync-env-secrets.sh") == [["--check", ".env"]]
    assert _calls(make_cluster_deploy.log, "kubectl") == []
    assert _calls(make_cluster_deploy.log, "helm") == []


# What `kubectl get deployments,statefulsets -o name` lists: the datastores are StatefulSets
CLUSTER_WORKLOADS = (
    "deployment.apps/backend\ndeployment.apps/client-agent\nstatefulset.apps/admin-db\nstatefulset.apps/redis\n"
)


@pytest.mark.parametrize(
    ("make_args", "followed"),
    [
        ([], "deployment.apps/backend"),
        (["SERVICE=redis"], "statefulset.apps/redis"),
        (["SVC=admin-db"], "statefulset.apps/admin-db"),
        (["SERVICE=client-agent", "SVC=redis"], "deployment.apps/client-agent"),
        (["SERVICE=nope"], None),
    ],
    ids=["default", "SERVICE, a StatefulSet", "SVC", "SERVICE wins", "unknown"],
)
def test_make_cluster_logs_finds_deployments_and_statefulsets(project_root, tmp_path, make_args, followed):
    """cluster-logs follows the named service whatever its kind, and lists the services for a name it can't find.

    It ran ``kubectl logs deploy/<name>``, so redis and admin-db, StatefulSets,
    were "not found". It took only SVC=, where make logs takes SERVICE=.
    """
    if shutil.which("make") is None:
        pytest.skip("needs make")
    platform = tmp_path / "platform"
    (platform / "scripts").mkdir(parents=True)
    shutil.copy(Path(project_root) / "Makefile", platform)
    (platform / "scripts" / "init_env.py").write_text("")
    (platform / ".env").write_text(ENV_FILE)
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    kubectl = bin_dir / "kubectl"
    kubectl.write_text("#!/bin/sh\n" + LOG_CALL + 'case "$*" in *" get "*) printf "%s" "$WORKLOADS" ;; esac\n')
    kubectl.chmod(0o755)
    log = tmp_path / "calls.log"
    clean = {k: v for k, v in os.environ.items() if not k.startswith("MAKE") and k not in ("SERVICE", "SVC")}
    result = subprocess.run(
        ["make", "cluster-logs", *make_args],
        cwd=platform,
        env={**clean, "PATH": f"{bin_dir}:{os.environ['PATH']}", "FAKE_LOG": str(log), "WORKLOADS": CLUSTER_WORKLOADS},
        capture_output=True,
        text=True,
        timeout=60,
    )
    logs_calls = [c for c in _calls(log, "kubectl") if "logs" in c]
    if followed:
        assert result.returncode == 0, result.stderr
        assert [c[c.index("logs") :] for c in logs_calls] == [["logs", "-f", followed, "--all-containers"]]
    else:
        assert result.returncode != 0
        assert "No service nope in the cluster" in result.stderr
        assert "  redis" in result.stderr.splitlines()
        assert logs_calls == []


def test_tilt_hashes_env_with_the_makefile_command(project_root):
    """The Tiltfile's ENV_CHECKSUM is the Makefile's, which the tests above run.

    Tilt isn't installed in CI, so this is what checks the Tiltfile's hash.
    """
    makefile = re.search(r"^ENV_CHECKSUM\s*:=\s*(.+)$", (Path(project_root) / "Makefile").read_text(), re.M)
    tiltfile = re.search(r'^ENV_CHECKSUM = "(.+)"$', (Path(project_root) / "Tiltfile").read_text(), re.M)
    assert makefile and tiltfile
    assert tiltfile.group(1) == makefile.group(1)
    assert "sha256sum" not in (Path(project_root) / "Tiltfile").read_text()


def test_cluster_push_covers_every_agent(project_root):
    """cluster-push-images.sh pushes every agent that has a helm-values.yaml, under the chart's image.

    The script lists its images by hand, and an agent missing from the list was
    never pushed, with no message: cluster-deploy then waited 10 minutes on an
    image that wasn't there. Each agent's line is its compose service and its
    chart name, which the chart turns into prometheus_<name>-devel.
    """
    script = (Path(project_root).parent / "infrastructure" / "scripts" / "cluster-push-images.sh").read_text()
    block = re.search(r"^images=\((.*?)^\)", script, re.MULTILINE | re.DOTALL)
    assert block, "no images=( ... ) list in cluster-push-images.sh"
    pushed = dict(re.findall(r'^\s*"(\S+) (\S+)"\s*$', block.group(1), re.MULTILINE))

    expected = {"backend": "backend", "frontend-prod": "frontend", "client-agent": "client-agent"}
    for values_file in sorted((Path(project_root) / "agents").glob("**/helm-values.yaml")):
        compose_file = values_file.parent / "docker-compose.yml"
        services = yaml.safe_load(compose_file.read_text())["services"] if compose_file.is_file() else {}
        for name, agent in yaml.safe_load(values_file.read_text())["agents"].items():
            where = values_file.relative_to(project_root)
            assert name in services, f"{where}: {name} is not a service in {compose_file.name}"
            assert agent["image"]["repository"] == f"prometheus_{name}-devel", (
                f"{where}: cluster-push-images.sh pushes {name} as prometheus_{name}-devel"
            )
            expected[name] = name

    missing = {s: n for s, n in expected.items() if pushed.get(s) != n}
    assert not missing, f'Add "<service> <name>" lines to cluster-push-images.sh for: {missing}'
    extra = set(pushed) - set(expected)
    assert not extra, f"cluster-push-images.sh pushes images the chart doesn't deploy: {sorted(extra)}"


# The chart's images that publish-images doesn't push yet: the debug and optional
# agents, which make cluster-deploy can't pull (configuration-reference.md says so).
# Publishing one means moving it off this list.
UNPUBLISHED_IMAGES = {
    "prometheus_artifact-debug-agent-devel",
    "prometheus_code-render-debug-agent-devel",
    "prometheus_corrosion-agent-devel",
    "prometheus_data-agent-devel",
    "prometheus_radiation-agent-devel",
    "prometheus_thermal-agent-devel",
    "prometheus_thread-pattern-agent-devel",
    "prometheus_osti-research-agent-devel",
}


def _chart_images(project_root: Path) -> dict[str, bool]:
    """Each first-party image the chart deploys, mapped to whether it's on by default.

    values.yaml names the backend, client-agent and frontend images, and each agent's
    helm-values.yaml its own.
    """
    values = yaml.safe_load(
        (Path(project_root).parent / "infrastructure" / "helm" / "prometheus" / "values.yaml").read_text()
    )
    components = [c for c in values.values() if isinstance(c, dict) and "image" in c]
    for values_file in sorted((Path(project_root) / "agents").glob("**/helm-values.yaml")):
        components += yaml.safe_load(values_file.read_text())["agents"].values()
    return {
        c["image"]["repository"]: c.get("enabled", True)
        for c in components
        if c["image"].get("repository", "").startswith("prometheus_")
    }


def _published_images(project_root: Path) -> set[str]:
    """The images publish.yml pushes: prometheus_<name><suffix> for each build-image.yml job."""
    workflow_file = Path(project_root).parent / ".github" / "workflows" / "publish.yml"
    workflow = yaml.safe_load(workflow_file.read_text())
    suffix = re.search(r'echo "suffix=(\S+)"', workflow_file.read_text())
    assert suffix, "publish.yml's meta job no longer sets suffix= the way this test reads it"
    return {
        f"prometheus_{job['with']['name']}{suffix.group(1)}"
        for job in workflow["jobs"].values()
        if job.get("uses", "").endswith("/build-image.yml")
    }


def test_every_chart_image_is_published_or_known_not_to_be(project_root):
    """publish-images pushes every image the chart turns on by default, and every other one it can.

    helm-smoke deploys images it built itself, so nothing else in CI sees an image the
    chart deploys that publish-images never pushes: make cluster-deploy then waits 10
    minutes on ImagePullBackOff. An image may go unpublished only if it's off by default
    and on UNPUBLISHED_IMAGES, so a new agent, on or off, needs a publish job or a
    deliberate entry there.
    """
    images = _chart_images(project_root)
    published = _published_images(project_root)

    assert "prometheus_backend-devel" in images and "prometheus_synthesis-agent-devel" in images
    on_but_unpublished = sorted(i for i, enabled in images.items() if enabled and i not in published)
    assert not on_but_unpublished, (
        f"Add a job to .github/workflows/publish.yml for these images, which the chart turns on by default: "
        f"{on_but_unpublished}"
    )
    unlisted = sorted(set(images) - published - UNPUBLISHED_IMAGES)
    assert not unlisted, (
        f"Add a job to .github/workflows/publish.yml, or add to UNPUBLISHED_IMAGES (and keep the image "
        f"off by default): {unlisted}"
    )
    stale = sorted(UNPUBLISHED_IMAGES & published)
    assert not stale, f"publish.yml now pushes these, so take them off UNPUBLISHED_IMAGES: {stale}"
    gone = sorted(UNPUBLISHED_IMAGES - set(images))
    assert not gone, f"The chart no longer deploys these, so take them off UNPUBLISHED_IMAGES: {gone}"
