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

/* Lists the stories' accessibility violations. Violations are warnings (a11y
 * test "todo", the default in .storybook/preview.tsx), so the stories pass and
 * Vitest's own output would hide them; this prints them after the run and writes them to
 * test-results/a11y-warnings.md, which CI adds to the job summary. Used by
 * vitest.storybook.config.ts. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/** Where the list goes after a run; CI appends it to the job summary. */
export const WARNINGS_FILE = "test-results/a11y-warnings.md";

/** What the Storybook a11y addon records on a story test's meta. */
interface A11yReport {
  type: string;
  status: "passed" | "warning" | "failed";
  result?: {
    violations?: { id: string; impact?: string; help: string; helpUrl: string; nodes: unknown[] }[];
  };
}

export interface StoryA11yWarning {
  /** The story file and the story's name. */
  story: string;
  /** The Vitest project, which names the theme: storybook-light or storybook-dark. */
  project: string;
  violations: { id: string; impact: string; help: string; helpUrl: string; count: number }[];
}

/** The warnings in one test's meta, or null when it has none. */
export function warningFrom(story: string, project: string, meta: unknown): StoryA11yWarning | null {
  const reports = (meta as { reports?: A11yReport[] } | undefined)?.reports ?? [];
  const a11y = reports.find((report) => report.type === "a11y" && report.status === "warning");
  const violations = a11y?.result?.violations ?? [];
  if (violations.length === 0) return null;
  return {
    story,
    project,
    violations: violations.map((v) => ({
      id: v.id,
      impact: v.impact ?? "unknown",
      help: v.help,
      helpUrl: v.helpUrl,
      count: v.nodes.length,
    })),
  };
}

/** The warnings as Markdown, for the terminal and the CI job summary. */
export function formatWarnings(warnings: StoryA11yWarning[]): string {
  if (warnings.length === 0) return "";
  const lines = [
    `### Accessibility warnings (${warnings.length} story runs)`,
    "",
    "Warnings only: these don't fail the build. Each problem should have a backlog ticket; see the frontend README's \"Accessibility checks\".",
    "",
    "| Story | Theme | Rule | Impact | Elements |",
    "|---|---|---|---|---|",
  ];
  for (const w of warnings) {
    // The project is "storybook-<theme>", and Vitest adds " (chromium)" for the browser
    const theme = w.project.replace(/^storybook-/, "").replace(/ \(.*\)$/, "");
    for (const v of w.violations) {
      lines.push(`| ${w.story} | ${theme} | [${v.id}](${v.helpUrl}): ${v.help} | ${v.impact} | ${v.count} |`);
    }
  }
  return lines.join("\n") + "\n";
}

/** Collects as tests finish, prints once at the end and hands the list to `save`. */
export class A11yWarningsCollector {
  private warnings: StoryA11yWarning[] = [];

  /** `save` gets the Markdown, or "" when nothing is known, so a stale list is cleared. */
  constructor(private readonly save: (text: string) => void) {}

  onTestCaseResult(testCase: {
    fullName: string;
    module: { relativeModuleId: string };
    project: { name: string };
    meta(): unknown;
  }) {
    const story = `${testCase.module.relativeModuleId} › ${testCase.fullName}`;
    const warning = warningFrom(story, testCase.project.name, testCase.meta());
    if (warning) this.warnings.push(warning);
  }

  onTestRunEnd() {
    const text = formatWarnings(this.warnings);
    if (text) console.warn(`\n${text}`);
    this.save(text);
  }
}

/** The Vitest reporter. Vitest calls it with its own argument, so it takes none of ours. */
export default class A11yWarningsReporter extends A11yWarningsCollector {
  constructor() {
    super((text) => {
      const file = resolve(WARNINGS_FILE);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    });
  }
}
