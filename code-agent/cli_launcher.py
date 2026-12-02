#!/usr/bin/env -S python3 -I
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

"""Start the Claude Code CLI with a clean environment.

The Agent SDK spawns the CLI with the agent's whole environment (AGENT_SECRET,
REDIS_PASSWORD, DeepLynx keys, ...) merged under ``ClaudeAgentOptions.env``,
and every Bash command Claude runs inherits it. The SDK's ``cli_path`` points
here instead: this keeps only allowlisted variables (process basics plus
the names listed in ``CODE_AGENT_PASS_ENV``), optionally drops to the
unprivileged user named by ``CODE_AGENT_RUN_AS`` (so the CLI cannot read the
agent process's ``/proc/<pid>/environ`` either), and execs the real CLI named
by ``CODE_AGENT_REAL_CLI``.

Runs with ``python3 -I`` because its working directory is the untrusted repo.
Standard library only.
"""

import os
import pwd
import sys

# Inherited names the CLI may keep: process basics, proxy and CA settings.
BASE_NAMES = {
    "PATH",
    "LANG",
    "LC_ALL",
    "TZ",
    "TERM",
    "TMPDIR",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
}
# Names the Agent SDK itself sets on the CLI process.
SDK_NAMES = {
    "PWD",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_SDK_READS_SESSION_STATE",
    "CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING",
    "TRACEPARENT",
    "TRACESTATE",
}
SDK_PREFIX = "CLAUDE_AGENT_SDK_"
# Comma-separated names the agent passed through ClaudeAgentOptions.env.
PASS_ENV = "CODE_AGENT_PASS_ENV"


def clean_environment(env: dict) -> dict:
    passed = {name for name in env.get(PASS_ENV, "").split(",") if name}
    keep = BASE_NAMES | SDK_NAMES | passed
    return {key: value for key, value in env.items() if key in keep or key.startswith(SDK_PREFIX)}


def drop_privileges(user: str) -> None:
    entry = pwd.getpwnam(user)
    os.setgroups([])
    os.setgid(entry.pw_gid)
    os.setuid(entry.pw_uid)


def main() -> None:
    real_cli = os.environ.get("CODE_AGENT_REAL_CLI")
    if not real_cli:
        sys.exit("cli_launcher: CODE_AGENT_REAL_CLI is not set")
    run_as = os.environ.get("CODE_AGENT_RUN_AS")
    env = clean_environment(dict(os.environ))
    if run_as and os.getuid() == 0:
        drop_privileges(run_as)
    os.execve(real_cli, [real_cli, *sys.argv[1:]], env)


if __name__ == "__main__":
    main()
