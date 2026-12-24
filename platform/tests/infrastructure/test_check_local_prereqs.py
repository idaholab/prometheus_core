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

"""Which tools infrastructure/scripts/check-local-prereqs.sh asks for in each mode.

Fake docker, k3d, kubectl and helm are put on PATH, with no tilt. Only
``make cluster-dev`` runs Tilt, so ``--cluster`` (cluster-up, cluster-deploy,
and CI's helm-smoke job, which has no Tilt) must pass without it.
"""

import re
import shutil
import subprocess
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(shutil.which("bash") is None, reason="needs bash")

FAKE_TOOLS = {
    "docker": '#!/bin/sh\n[ "$1" = version ] && echo 29.0.0\nexit 0\n',
    "k3d": "#!/bin/sh\necho 'k3d version v5.9.0'\n",
    "kubectl": "#!/bin/sh\necho 'Client Version: v1.37.1'\n",
    "helm": "#!/bin/sh\necho v4.3.0\n",
}


@pytest.fixture
def run_check(project_root, tmp_path):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    for name, body in FAKE_TOOLS.items():
        tool = bin_dir / name
        tool.write_text(body)
        tool.chmod(0o755)
    script = Path(project_root).parent / "infrastructure" / "scripts" / "check-local-prereqs.sh"

    def run(mode: str) -> subprocess.CompletedProcess[str]:
        # Only the fakes plus the basics the script's own pipeline needs; a real tilt can't leak in
        for basic in ("sort", "head", "grep", "printf", "env", "bash"):
            path = shutil.which(basic)
            if path and not (bin_dir / basic).exists():
                (bin_dir / basic).symlink_to(path)
        return subprocess.run(
            ["bash", str(script), mode],
            env={"PATH": str(bin_dir)},
            capture_output=True,
            text=True,
            timeout=30,
        )

    return run


def test_cluster_mode_does_not_need_tilt(run_check):
    result = run_check("--cluster")
    assert result.returncode == 0, result.stdout
    assert "tilt" not in result.stdout.lower()


def test_cluster_dev_mode_needs_tilt(run_check):
    result = run_check("--cluster-dev")
    assert result.returncode != 0
    assert "The tilt command is not available" in result.stdout


def test_cluster_dev_mode_passes_with_tilt(run_check, tmp_path):
    tilt = tmp_path / "bin" / "tilt"
    tilt.write_text("#!/bin/sh\necho 'v0.37.8, built 2026-01-01'\n")
    tilt.chmod(0o755)
    result = run_check("--cluster-dev")
    assert result.returncode == 0, result.stdout


def test_make_runs_tilt_check_only_for_cluster_dev(project_root):
    makefile = (Path(project_root) / "Makefile").read_text()
    flags = {}
    current = None
    for line in makefile.splitlines():
        if line and not line.startswith(("\t", " ", "#")) and ":" in line and "=" not in line.split(":")[0]:
            current = line.split(":")[0]
        if "check-local-prereqs.sh --cluster" in line and current:
            flags[current] = line.split("check-local-prereqs.sh")[1].split()[0]
    # cluster-dev runs it in its preflight prerequisite, before the base image
    assert flags.get("cluster-dev-preflight") == "--cluster-dev"
    assert re.search(r"^cluster-dev:[^#\n]*\bcluster-dev-preflight\b", makefile, re.M)
    assert flags.get("cluster-up") == "--cluster"
    assert flags.get("cluster-deploy") == "--cluster"
    assert [t for t, f in flags.items() if f == "--cluster-dev"] == ["cluster-dev-preflight"]
