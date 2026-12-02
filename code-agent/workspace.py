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

"""Per-task git workspaces for the code agent.

Each task gets ``<root>/<task_id>/`` holding ``repo/`` (the working tree Claude
edits) and ``home/`` (the CLI's ``HOME`` and ``TMPDIR``, so its config and
transcripts stay out of the repo and out of other tasks). The working tree is
always a git repository with a recorded base commit, so the change Claude made,
including any commits it created and any untracked files, is one ``git diff``
against that base.

Claude controls the repository, including ``.git/config`` and
``.gitattributes``, which can make git run arbitrary commands (fsmonitor, diff
drivers, clean filters). Every git command therefore runs as the workspace
owner, the same unprivileged user as the CLI, with a minimal environment, and
the agent process never writes inside the workspace.
"""

from __future__ import annotations

import asyncio
import os
import re
import shutil
from dataclasses import dataclass
from pathlib import Path

GIT_TIMEOUT_SECONDS = 300
_GIT_IDENTITY = ["-c", "user.name=Prometheus Code Agent", "-c", "user.email=code-agent@prometheus"]
_EXCLUDES = Path(__file__).resolve().with_name("git-excludes")
_GIT_BASE = [
    "git",
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "core.fsmonitor=false",
    "-c",
    f"core.excludesFile={_EXCLUDES}",
]
_GIT_ENV_NAMES = (
    "PATH",
    "LANG",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
)
_SAFE_TASK_ID = re.compile(r"[^A-Za-z0-9._-]+")


class WorkspaceError(RuntimeError):
    """Raised when a workspace cannot be prepared or inspected."""


@dataclass(frozen=True)
class Workspace:
    """One task's directories and the commit its diff is taken against."""

    root: Path
    repo: Path
    home: Path
    base_commit: str
    owner: str | None = None


async def _git(
    *args: str,
    home: Path,
    cwd: Path | None = None,
    user: str | None = None,
    identity: bool = False,
) -> str:
    cmd = [*_GIT_BASE, *(_GIT_IDENTITY if identity else []), *args]
    env = {name: os.environ[name] for name in _GIT_ENV_NAMES if name in os.environ}
    env.update(HOME=str(home), GIT_TERMINAL_PROMPT="0", GIT_CONFIG_NOSYSTEM="1")
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        cwd=str(cwd) if cwd else None,
        env=env,
        user=user,
        group=user,
        extra_groups=[] if user else None,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout, stderr = await asyncio.wait_for(proc.communicate(), GIT_TIMEOUT_SECONDS)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        raise WorkspaceError(f"git {args[0]} timed out after {GIT_TIMEOUT_SECONDS}s") from None
    if proc.returncode != 0:
        detail = stderr.decode(errors="replace").strip() or f"exit code {proc.returncode}"
        raise WorkspaceError(f"git {args[0]} failed: {detail}")
    return stdout.decode(errors="replace")


def validate_repo(repo: object) -> tuple[str | None, str | None]:
    """Return ``(url, ref)`` from the ``repo`` input, or raise ``ValueError``.

    Only ``https://`` URLs are accepted: ``file://``, local paths and ``ext::``
    transports would let a caller read or execute things inside the container.
    """
    if repo is None:
        return None, None
    if not isinstance(repo, dict):
        raise ValueError("repo must be an object with url and optional ref")
    url = str(repo.get("url") or "").strip() or None
    ref = str(repo.get("ref") or "").strip() or None
    if url is None:
        if ref is not None:
            raise ValueError("repo.ref was given without repo.url")
        return None, None
    if not url.startswith("https://"):
        raise ValueError("repo.url must be an https:// URL")
    if ref is not None and ref.startswith("-"):
        raise ValueError("repo.ref must not start with '-'")
    return url, ref


async def create_workspace(
    root: Path,
    task_id: str,
    *,
    url: str | None,
    ref: str | None,
    owner: str | None = None,
) -> Workspace:
    """Create the task directories and check out (or initialise) the repo."""
    task_root = root / (_SAFE_TASK_ID.sub("_", task_id) or "task")
    if task_root.exists():
        shutil.rmtree(task_root)
    repo_dir = task_root / "repo"
    home_dir = task_root / "home"
    (home_dir / "tmp").mkdir(parents=True)
    if owner:
        for path in (task_root, home_dir, home_dir / "tmp"):
            shutil.chown(path, owner, owner)
    workspace = Workspace(task_root, repo_dir, home_dir, base_commit="", owner=owner)

    if url is None:
        await _run(workspace, "init", "--quiet", str(repo_dir), cwd=task_root)
        await _run(
            workspace, "commit", "--quiet", "--allow-empty", "-m", "Empty workspace", identity=True
        )
    else:
        await _run(workspace, "clone", "--quiet", "--", url, str(repo_dir), cwd=task_root)
        if ref is not None:
            await _run(workspace, "checkout", "--quiet", "--detach", ref)

    base_commit = (await _run(workspace, "rev-parse", "HEAD")).strip()
    return Workspace(task_root, repo_dir, home_dir, base_commit=base_commit, owner=owner)


async def _run(
    workspace: Workspace, *args: str, cwd: Path | None = None, identity: bool = False
) -> str:
    return await _git(
        *args,
        home=workspace.home,
        cwd=cwd or workspace.repo,
        user=workspace.owner,
        identity=identity,
    )


@dataclass(frozen=True)
class Change:
    """What changed in a workspace relative to its base commit."""

    patch: str
    stat: str
    files: list[str]


async def collect_change(workspace: Workspace) -> Change:
    """Stage everything and diff it, commits included, against the base."""
    base = workspace.base_commit
    await _run(workspace, "add", "--all")
    diff = ["diff", "--cached", "--no-ext-diff", "--no-textconv", base]
    patch = await _run(workspace, *diff[:-1], "--binary", base)
    stat = (await _run(workspace, *diff[:-1], "--stat", base)).strip()
    names = await _run(workspace, *diff[:-1], "--name-only", base)
    return Change(patch=patch, stat=stat, files=[n for n in names.splitlines() if n])


def remove_workspace(workspace: Workspace) -> None:
    shutil.rmtree(workspace.root, ignore_errors=True)
