// This file is part of Prometheus
// https://inl.gov/super-intelligence/prometheus/
//
// Copyright 2026 Battelle Energy Alliance, LLC
// All rights reserved, see NOTICE.txt for full restrictions
// https://github.com/idaholab/prometheus_core/blob/main/NOTICE.txt
//
// Licensed under the MIT License, please see LICENSE for details
// https://github.com/idaholab/prometheus_core/blob/main/LICENSE
//
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { A11yWarningsCollector, cell, formatWarnings, reportedRules, warningFrom } from "./a11yWarnings";
import { FIXTURE_PROJECT, FIXTURE_RULE, themeProject } from "./storyProjects";

// The shape the Storybook a11y addon records on a "todo" story's test meta
const TODO_META = {
  reports: [
    {
      type: "a11y",
      status: "warning",
      result: {
        violations: [
          {
            id: "color-contrast",
            impact: "serious",
            help: "Elements must meet minimum color contrast ratio thresholds",
            helpUrl: "https://dequeuniversity.com/rules/axe/4.14/color-contrast",
            nodes: [{}, {}],
          },
        ],
      },
    },
  ],
};

afterEach(() => {
  vi.restoreAllMocks();
});

test("reads_the_violations_of_a_todo_story", () => {
  assert.deepEqual(warningFrom("Status/Warning", "storybook-light", TODO_META), {
    story: "Status/Warning",
    project: "storybook-light",
    violations: [
      {
        id: "color-contrast",
        impact: "serious",
        help: "Elements must meet minimum color contrast ratio thresholds",
        helpUrl: "https://dequeuniversity.com/rules/axe/4.14/color-contrast",
        count: 2,
      },
    ],
  });
});

test("ignores_passing_stories_and_tests_with_no_a11y_report", () => {
  assert.equal(warningFrom("A", "storybook-dark", { reports: [{ type: "a11y", status: "passed" }] }), null);
  assert.equal(warningFrom("A", "storybook-dark", { reports: [{ type: "other", status: "warning" }] }), null);
  assert.equal(warningFrom("A", "storybook-dark", {}), null);
  assert.equal(warningFrom("A", "storybook-dark", undefined), null);
});

test("defaults_a_missing_impact_to_unknown", () => {
  const meta = structuredClone(TODO_META);
  delete (meta.reports[0].result.violations[0] as { impact?: string }).impact;
  assert.equal(warningFrom("A", "storybook-light", meta)?.violations[0].impact, "unknown");
});

test("formats_a_table_with_the_theme_and_rule_link", () => {
  const text = formatWarnings([warningFrom("Status/Warning", "storybook-light", TODO_META)!]);
  assert.match(text, /Accessibility warnings \(1 story run\)/);
  assert.match(
    text,
    /\| Status\/Warning \| light \| \[color-contrast\]\(https:\/\/dequeuniversity\.com\/rules\/axe\/4\.14\/color-contrast\): Elements must meet minimum color contrast ratio thresholds \| serious \| 2 \|/,
  );
  assert.equal(formatWarnings([]), "");
});

test("counts_more_than_one_story_run_in_the_plural", () => {
  const w = warningFrom("Status/Warning", "storybook-light", TODO_META)!;
  assert.match(formatWarnings([w, w]), /Accessibility warnings \(2 story runs\)/);
});

/** A collector whose saved list and fixture result the test can read. */
function collect() {
  const saved: string[] = [];
  const fixture: (boolean | null)[] = [];
  const collector = new A11yWarningsCollector(
    (text) => saved.push(text),
    (caught) => fixture.push(caught),
  );
  return { collector, saved, fixture };
}

const storyCase = (project: string, meta: unknown) => ({
  fullName: "Warning",
  module: { relativeModuleId: "src/components/ui/StatusPill/StatusPill.stories.tsx" },
  project: { name: project },
  meta: () => meta,
});

/** The a11y report the addon records on a story where axe found `rules`. */
const reportWith = (rules: string[]) => ({
  reports: [
    {
      type: "a11y",
      status: "warning",
      result: {
        violations: rules.map((id) => ({ id, impact: "critical", help: id, helpUrl: "", nodes: [{}] })),
      },
    },
  ],
});

test("collector_prints_once_at_the_end_and_saves_the_list", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { collector, saved, fixture } = collect();

  collector.onTestCaseResult(storyCase(`${themeProject("dark")} (chromium)`, {}));
  collector.onTestCaseResult(storyCase(`${themeProject("dark")} (chromium)`, TODO_META));
  collector.onTestRunEnd();

  assert.equal(warn.mock.calls.length, 1);
  assert.match(
    String(warn.mock.calls[0][0]),
    /\| src\/components\/ui\/StatusPill\/StatusPill\.stories\.tsx › Warning \| dark \|/,
  );
  assert.equal(saved.length, 1);
  assert.match(saved[0], /Accessibility warnings/);
  // The fixture didn't run, so there's no fixture result
  assert.deepEqual(fixture, [null]);
});

test("collector_stays_quiet_and_saves_an_empty_list_when_nothing_is_known", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { collector, saved } = collect();
  collector.onTestRunEnd();
  assert.equal(warn.mock.calls.length, 0);
  assert.deepEqual(saved, [""]);
});

test("collector_records_the_fixture_as_caught_and_keeps_it_off_the_list", () => {
  const { collector, saved, fixture } = collect();
  collector.onTestCaseResult(storyCase(`${FIXTURE_PROJECT} (chromium)`, reportWith([FIXTURE_RULE])));
  collector.onTestRunEnd();
  assert.deepEqual(fixture, [true]);
  assert.deepEqual(saved, [""]);
});

test("collector_records_the_fixture_as_missed_when_axe_reported_something_else_or_nothing", () => {
  const other = collect();
  other.collector.onTestCaseResult(
    storyCase(`${FIXTURE_PROJECT} (chromium)`, reportWith(["color-contrast"])),
  );
  other.collector.onTestRunEnd();
  assert.deepEqual(other.fixture, [false]);

  const nothing = collect();
  nothing.collector.onTestCaseResult(storyCase(`${FIXTURE_PROJECT} (chromium)`, {}));
  nothing.collector.onTestRunEnd();
  assert.deepEqual(nothing.fixture, [false]);
});

test("reads_rules_from_a_failed_or_passed_report_too", () => {
  const failed = { reports: [{ type: "a11y", status: "failed", result: { violations: [{ id: "x" }] } }] };
  assert.deepEqual(reportedRules(failed), ["x"]);
  assert.deepEqual(
    reportedRules({ reports: [{ type: "a11y", status: "passed", result: { violations: [] } }] }),
    [],
  );
  assert.deepEqual(reportedRules(undefined), []);
});

test("escapes_pipes_and_line_breaks_so_a_story_name_cant_break_the_table", () => {
  assert.equal(cell("a | b\n  c"), "a \\| b c");
  const text = formatWarnings([warningFrom("Odd | name", "storybook-light", TODO_META)!]);
  const row = text.split("\n").find((line) => line.startsWith("| Odd"))!;
  // Five cells: the escaped pipe isn't counted as a column edge
  assert.equal(row.split(/(?<!\\)\|/).length - 2, 5);
});
