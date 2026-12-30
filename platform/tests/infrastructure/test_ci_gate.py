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

"""The test workflow's ci-ok job, the one required check, covers every job that must block a merge."""

from pathlib import Path

import pytest
import yaml

GATE = "ci-ok"

# Jobs that run but don't block a merge. Moving one into ci-ok's `needs` makes it required
NOT_REQUIRED = {
    "helm-lint",
    "helm-smoke",
    "platform-frontend-e2e",
    "platform-frontend-e2e-full",
    "platform-backend-openapi",
    "platform-up-frontend-prod",
    "cluster-scripts-macos",
}


@pytest.fixture(scope="module")
def jobs(project_root: Path) -> dict[str, dict]:
    """The test workflow's jobs, by job id."""
    workflow = yaml.safe_load((project_root.parent / ".github" / "workflows" / "test.yml").read_text(encoding="utf-8"))
    return workflow["jobs"]


def test_every_job_is_required_or_listed_as_not(jobs: dict[str, dict]):
    """Each job is in ci-ok's needs or in NOT_REQUIRED, so a new job can't be left out of the gate unnoticed."""
    needs = set(jobs[GATE]["needs"])
    others = set(jobs) - {GATE}
    assert not needs & NOT_REQUIRED, f"in ci-ok's needs and in NOT_REQUIRED: {sorted(needs & NOT_REQUIRED)}"
    assert needs | NOT_REQUIRED == others, (
        f"not in ci-ok's needs or NOT_REQUIRED: {sorted(others - needs - NOT_REQUIRED)}; "
        f"listed but not jobs: {sorted((needs | NOT_REQUIRED) - others)}"
    )


def test_gate_needs_what_its_jobs_need(jobs: dict[str, dict]):
    """A job skipped because its own need failed counts as passed, so ci-ok must need that job too."""
    needs = set(jobs[GATE]["needs"])
    for job_id in sorted(needs):
        upstream = jobs[job_id].get("needs", [])
        upstream = {upstream} if isinstance(upstream, str) else set(upstream)
        assert upstream <= needs, f"{job_id} needs {sorted(upstream - needs)}, which ci-ok doesn't"


def test_gate_always_runs(jobs: dict[str, dict]):
    """ci-ok runs when a job failed or the run was cancelled; skipped, it would count as passed."""
    assert jobs[GATE]["if"] == "${{ always() }}"
