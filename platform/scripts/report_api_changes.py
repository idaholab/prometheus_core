#!/usr/bin/env python3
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

"""Turn oasdiff's JSON findings into GitHub annotations and a job summary.

    report_api_changes.py FINDINGS.json SPEC [--summary FILE] [--title TEXT]

FINDINGS.json is the output of ``oasdiff breaking --format json`` (a list, one
entry per finding, each with a ``level``: 1 info, 2 warning, 3 error). oasdiff
lists every level whatever ``--fail-on`` says, so this script applies the
threshold itself. SPEC is the repository path of the OpenAPI document, which the
annotations are attached to.

A finding at or above ``--fail-level`` (default 3, an error) becomes an
``::error`` line on the route it is about, in the new document, so GitHub shows
it in the pull request's "Files changed" tab. oasdiff only locates a finding in
the base document, and a removed property has no line in the new one, so the
annotation goes on the line where the route starts, which exists in both. A
warning (level 2) is only listed in the summary.

With ``--summary``, a markdown table is appended to that file, which is
``$GITHUB_STEP_SUMMARY`` in a workflow.

Exits 1 if there is at least one failing finding, so the step can stand in for the
check. Standard library only.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def route_line(spec_lines: list[str], path: str) -> int:
    """The 1-based line where ``path`` starts in the document, or 1 if it is absent.

    ``openapi.json`` is written by ``json.dumps(..., indent=2)``, so a route key
    sits on a line of its own, such as ``    "/v1/agents": {``.
    """
    needle = json.dumps(path) + ": {"
    for number, line in enumerate(spec_lines, start=1):
        if line.strip() == needle:
            return number
    return 1


def escape_data(text: str) -> str:
    """Escape a message for a workflow command, so it stays on one line."""
    return text.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")


def escape_property(text: str) -> str:
    """Escape a workflow command property such as ``file`` or ``title``."""
    return escape_data(text).replace(":", "%3A").replace(",", "%2C")


def annotation(finding: dict, spec: str, line: int) -> str:
    where = f"{finding.get('operation', '')} {finding.get('path', '')}".strip()
    title = f"{finding.get('id', 'api change')}: {where}" if where else str(finding.get("id", "api change"))
    message = finding.get("text", "")
    return f"::error file={escape_property(spec)},line={line},title={escape_property(title)}::{escape_data(message)}"


LEVEL_NAMES = {1: "info", 2: "warning", 3: "error"}


def summary_markdown(findings: list[dict], title: str, fail_level: int = 3) -> str:
    """A markdown table of the findings that matter: failing ones and warnings."""
    shown = [f for f in findings if int(f.get("level", 3)) >= min(fail_level, 2)]
    out = [f"### {title}", ""]
    if not shown:
        out.append("No breaking changes.")
        return "\n".join(out) + "\n"
    out += ["| Level | Route | Rule | What changed |", "| --- | --- | --- | --- |"]
    for f in shown:
        route = f"`{f.get('operation', '')} {f.get('path', '')}`".replace("`` ", "`")
        text = str(f.get("text", "")).replace("|", "\\|").replace("\n", " ")
        level = LEVEL_NAMES.get(int(f.get("level", 3)), "error")
        out.append(f"| {level} | {route} | `{f.get('id', '')}` | {text} |")
    return "\n".join(out) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("findings", type=Path, help="oasdiff --format json output")
    parser.add_argument("spec", help="repository path of the OpenAPI document")
    parser.add_argument("--summary", type=Path, help="append a markdown table to this file")
    parser.add_argument("--title", default="Breaking API changes", help="heading of the summary")
    parser.add_argument(
        "--fail-level",
        type=int,
        default=3,
        choices=(1, 2, 3),
        help="lowest level that fails: 1 info, 2 warning, 3 error (default)",
    )
    args = parser.parse_args(argv)

    text = args.findings.read_text(encoding="utf-8").strip()
    findings = json.loads(text) if text else []
    if not isinstance(findings, list):
        print(f"{args.findings}: expected a JSON list of findings", file=sys.stderr)
        return 2

    failing = [f for f in findings if int(f.get("level", 3)) >= args.fail_level]
    spec_lines = Path(args.spec).read_text(encoding="utf-8").splitlines()
    for finding in failing:
        print(annotation(finding, args.spec, route_line(spec_lines, str(finding.get("path", "")))))

    if args.summary is not None:
        with args.summary.open("a", encoding="utf-8") as handle:
            handle.write(summary_markdown(findings, args.title, args.fail_level))
    return 1 if failing else 0


if __name__ == "__main__":
    sys.exit(main())
