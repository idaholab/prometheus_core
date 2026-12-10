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

"""Tests for platform/scripts/report_api_changes.py."""

import importlib.util
import json
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "report_api_changes.py"

SPEC = {
    "openapi": "3.1.0",
    "paths": {
        "/v1/agents": {"get": {}},
        "/v1/interactions": {"post": {}},
    },
}
FINDING = {
    "id": "response-required-property-removed",
    "text": "removed the required property `agent_token` from the response with the `200` status",
    "operation": "POST",
    "path": "/v1/interactions",
    "level": 3,
}
WARNING = {
    "id": "response-non-success-status-removed",
    "text": "removed the non-success response with the status `503`",
    "operation": "GET",
    "path": "/v1/agents",
    "level": 2,
}
INFO = {"id": "endpoint-added", "text": "endpoint added", "operation": "GET", "path": "/v1/new", "level": 1}


@pytest.fixture(scope="module")
def report():
    """The report_api_changes script, imported as a module."""
    spec = importlib.util.spec_from_file_location("report_api_changes", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def spec_file(tmp_path):
    """A spec written the way export_openapi.py writes it (two-space indent)."""
    path = tmp_path / "openapi.json"
    path.write_text(json.dumps(SPEC, indent=2) + "\n", encoding="utf-8")
    return path


def write_findings(tmp_path, findings):
    path = tmp_path / "findings.json"
    path.write_text(json.dumps(findings), encoding="utf-8")
    return path


def test_route_line_finds_the_route_key(report, spec_file):
    """The line is the route's own key, counted from 1."""
    lines = spec_file.read_text(encoding="utf-8").splitlines()
    line = report.route_line(lines, "/v1/interactions")
    assert lines[line - 1].strip() == '"/v1/interactions": {'


def test_route_line_falls_back_to_the_first_line(report, spec_file):
    """A path that is not in the document, or no path at all, still gives a valid line."""
    lines = spec_file.read_text(encoding="utf-8").splitlines()
    assert report.route_line(lines, "/gone") == 1
    assert report.route_line(lines, "") == 1


def test_route_line_ignores_a_path_mentioned_elsewhere(report):
    """Only a line that is exactly the route key counts, not a description that quotes it."""
    lines = ["{", '  "description": "see \\"/v1/agents\\": {here}",', '  "/v1/agents": {']
    assert report.route_line(lines, "/v1/agents") == 3


def test_annotation_is_one_line_with_file_and_line(report):
    """The workflow command names the file and line, and carries the finding's text."""
    text = report.annotation(FINDING, "platform/backend/openapi/openapi.json", 12)
    assert text.startswith("::error file=platform/backend/openapi/openapi.json,line=12,title=")
    assert "response-required-property-removed" in text
    assert "POST /v1/interactions" in text
    assert text.endswith("with the `200` status")
    assert "\n" not in text


def test_annotation_escapes_what_would_break_the_command(report):
    """A newline or percent in the message, or a comma in the title, can't end the command early."""
    finding = {"id": "a,b", "text": "50% of\nroutes", "operation": "GET", "path": "/x"}
    text = report.annotation(finding, "f.json", 3)
    assert "\n" not in text
    assert "50%25 of%0Aroutes" in text
    assert "title=a%2Cb%3A GET /x" in text


def test_summary_lists_each_finding_and_escapes_pipes(report):
    """A pipe in the text would split a table cell."""
    finding = dict(FINDING, text="a | b")
    out = report.summary_markdown([finding], "Strict")
    assert out.startswith("### Strict")
    assert "| error | `POST /v1/interactions` | `response-required-property-removed` | a \\| b |" in out


def test_summary_shows_warnings_but_not_info(report):
    """A reviewer wants to see a removed status; an added route is not worth a row."""
    out = report.summary_markdown([FINDING, WARNING, INFO], "Strict")
    assert "| warning | `GET /v1/agents` |" in out
    assert "endpoint-added" not in out


def test_summary_without_findings_says_so(report):
    assert "No breaking changes." in report.summary_markdown([], "Strict")


def test_main_exits_1_and_prints_annotations_when_there_are_findings(report, spec_file, tmp_path, capsys):
    findings = write_findings(tmp_path, [FINDING])
    summary = tmp_path / "summary.md"
    code = report.main([str(findings), str(spec_file), "--summary", str(summary), "--title", "SDK routes"])
    out = capsys.readouterr().out
    assert code == 1
    assert out.startswith(f"::error file={spec_file},line=")
    assert "### SDK routes" in summary.read_text(encoding="utf-8")


def test_main_appends_to_an_existing_summary(report, spec_file, tmp_path):
    """$GITHUB_STEP_SUMMARY already holds earlier steps' output."""
    findings = write_findings(tmp_path, [FINDING])
    summary = tmp_path / "summary.md"
    summary.write_text("earlier\n", encoding="utf-8")
    report.main([str(findings), str(spec_file), "--summary", str(summary)])
    text = summary.read_text(encoding="utf-8")
    assert text.startswith("earlier\n")
    assert "Breaking API changes" in text


def test_main_does_not_fail_or_annotate_a_warning(report, spec_file, tmp_path, capsys):
    """oasdiff lists warnings and info with the errors, whatever --fail-on says."""
    findings = write_findings(tmp_path, [WARNING, INFO])
    summary = tmp_path / "summary.md"
    assert report.main([str(findings), str(spec_file), "--summary", str(summary)]) == 0
    assert capsys.readouterr().out == ""
    assert "| warning |" in summary.read_text(encoding="utf-8")


def test_main_fail_level_2_fails_on_a_warning(report, spec_file, tmp_path, capsys):
    findings = write_findings(tmp_path, [WARNING])
    assert report.main([str(findings), str(spec_file), "--fail-level", "2"]) == 1
    assert capsys.readouterr().out.startswith("::error ")


def test_main_treats_a_finding_without_a_level_as_an_error(report, spec_file, tmp_path):
    """Failing on an unreadable level is the safe side."""
    finding = {key: value for key, value in FINDING.items() if key != "level"}
    findings = write_findings(tmp_path, [finding])
    assert report.main([str(findings), str(spec_file)]) == 1


@pytest.mark.parametrize("content", ["[]", "", "  \n"])
def test_main_exits_0_for_no_findings(report, spec_file, tmp_path, capsys, content):
    """oasdiff prints nothing at all when there is nothing to report."""
    findings = tmp_path / "findings.json"
    findings.write_text(content, encoding="utf-8")
    assert report.main([str(findings), str(spec_file)]) == 0
    assert capsys.readouterr().out == ""


def test_main_rejects_output_that_is_not_a_list(report, spec_file, tmp_path, capsys):
    findings = write_findings(tmp_path, {"error": "boom"})
    assert report.main([str(findings), str(spec_file)]) == 2
    assert "expected a JSON list" in capsys.readouterr().err
