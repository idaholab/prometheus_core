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
import { A11yWarningsCollector, formatWarnings, warningFrom } from "./a11yWarnings";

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
  assert.match(text, /Known accessibility violations \(1 story runs, not failing\)/);
  assert.match(
    text,
    /\| Status\/Warning \| light \| \[color-contrast\]\(https:\/\/dequeuniversity\.com\/rules\/axe\/4\.14\/color-contrast\): Elements must meet minimum color contrast ratio thresholds \| serious \| 2 \|/,
  );
  assert.equal(formatWarnings([]), "");
});

test("collector_prints_once_at_the_end_and_saves_the_list", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const saved: string[] = [];
  const collector = new A11yWarningsCollector((text) => saved.push(text));

  const testCase = (meta: unknown) => ({
    fullName: "Warning",
    module: { relativeModuleId: "src/components/ui/StatusPill/StatusPill.stories.tsx" },
    project: { name: "storybook-dark (chromium)" },
    meta: () => meta,
  });
  collector.onTestCaseResult(testCase({}));
  collector.onTestCaseResult(testCase(TODO_META));
  collector.onTestRunEnd();

  assert.equal(warn.mock.calls.length, 1);
  assert.match(
    String(warn.mock.calls[0][0]),
    /\| src\/components\/ui\/StatusPill\/StatusPill\.stories\.tsx › Warning \| dark \|/,
  );
  assert.equal(saved.length, 1);
  assert.match(saved[0], /Known accessibility violations/);
});

test("collector_stays_quiet_and_saves_an_empty_list_when_nothing_is_known", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const saved: string[] = [];
  new A11yWarningsCollector((text) => saved.push(text)).onTestRunEnd();
  assert.equal(warn.mock.calls.length, 0);
  assert.deepEqual(saved, [""]);
});
