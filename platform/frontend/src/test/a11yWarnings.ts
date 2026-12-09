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
 * Vitest's own output would hide them; this prints them after the run and writes
 * them to test-results/a11y-warnings.md, which CI adds to the job summary.
 *
 * It also records whether the fixture story's known problem was found
 * (src/test/A11yFixture.stories.tsx), and scripts/check-a11y-fixture.mjs fails
 * the run when it wasn't. The reporter can't fail the run itself: Vitest has
 * settled the result by the time a reporter hears of it, and the reporter's
 * `process` is Vite's stand-in. Used by vitest.storybook.config.ts. */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FIXTURE_RULE, isFixtureProject, themeOf } from "./storyProjects";

/** Where the list goes after a run; CI appends it to the job summary. */
export const WARNINGS_FILE = "test-results/a11y-warnings.md";

/** "caught" or "missed" for the fixture story; no file when it didn't run. */
export const FIXTURE_RESULT_FILE = "test-results/a11y-fixture.txt";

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
  /** The Vitest project, which names the theme (see storyProjects.ts). */
  project: string;
  violations: { id: string; impact: string; help: string; helpUrl: string; count: number }[];
}

const a11yReport = (meta: unknown) =>
  ((meta as { reports?: A11yReport[] } | undefined)?.reports ?? []).find((report) => report.type === "a11y");

/** The warnings in one test's meta, or null when it has none. */
export function warningFrom(story: string, project: string, meta: unknown): StoryA11yWarning | null {
  const report = a11yReport(meta);
  const violations = report?.status === "warning" ? (report.result?.violations ?? []) : [];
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

/** The rule ids axe reported in one test's meta, whatever the status. */
export function reportedRules(meta: unknown): string[] {
  return a11yReport(meta)?.result?.violations?.map((violation) => violation.id) ?? [];
}

/** Text made safe for one Markdown table cell: a `|` would end the cell and a
 * line break the row. */
export const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");

/** The warnings as Markdown, for the terminal and the CI job summary. */
export function formatWarnings(warnings: StoryA11yWarning[]): string {
  if (warnings.length === 0) return "";
  const lines = [
    `### Accessibility warnings (${warnings.length} ${warnings.length === 1 ? "story run" : "story runs"})`,
    "",
    "Warnings only: these don't fail the build. Each problem should have a backlog ticket; see the frontend README's \"Accessibility checks\".",
    "",
    "| Story | Theme | Rule | Impact | Elements |",
    "|---|---|---|---|---|",
  ];
  for (const w of warnings) {
    const theme = themeOf(w.project) ?? w.project;
    for (const v of w.violations) {
      lines.push(
        `| ${cell(w.story)} | ${cell(theme)} | [${cell(v.id)}](${v.helpUrl}): ${cell(v.help)} | ${cell(v.impact)} | ${v.count} |`,
      );
    }
  }
  return lines.join("\n") + "\n";
}

/** Collects as tests finish, and at the end hands the list and the fixture result on. */
export class A11yWarningsCollector {
  private warnings: StoryA11yWarning[] = [];
  /** null until the fixture story runs; then whether axe found its problem. */
  private fixtureCaught: boolean | null = null;

  /** `save` gets the Markdown, or "" when nothing is known, so a stale list is
   * cleared. `saveFixture` gets the fixture result, or null when it didn't run. */
  constructor(
    private readonly save: (text: string) => void,
    private readonly saveFixture: (caught: boolean | null) => void,
  ) {}

  onTestCaseResult(testCase: {
    fullName: string;
    module: { relativeModuleId: string };
    project: { name: string };
    meta(): unknown;
  }) {
    // The fixture's problem is on purpose: record whether axe found it, don't list it
    if (isFixtureProject(testCase.project.name)) {
      const caught = reportedRules(testCase.meta()).includes(FIXTURE_RULE);
      this.fixtureCaught = (this.fixtureCaught ?? true) && caught;
      return;
    }
    const story = `${testCase.module.relativeModuleId} › ${testCase.fullName}`;
    const warning = warningFrom(story, testCase.project.name, testCase.meta());
    if (warning) this.warnings.push(warning);
  }

  onTestRunEnd() {
    const text = formatWarnings(this.warnings);
    if (text) console.warn(`\n${text}`);
    this.save(text);
    this.saveFixture(this.fixtureCaught);
  }
}

/** The frontend folder, so the results land in the same place whatever
 * folder Vitest was started from. This file is src/test/a11yWarnings.ts. */
const FRONTEND_DIR = fileURLToPath(new URL("../..", import.meta.url));

/** Writes `text` to a file under the frontend folder, creating its folder. */
function writeResult(path: string, text: string) {
  const file = resolve(FRONTEND_DIR, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** The Vitest reporter. Vitest calls it with its own argument, so it takes none of ours. */
export default class A11yWarningsReporter extends A11yWarningsCollector {
  constructor() {
    super(
      (text) => writeResult(WARNINGS_FILE, text),
      (caught) => {
        if (caught === null) rmSync(resolve(FRONTEND_DIR, FIXTURE_RESULT_FILE), { force: true });
        else writeResult(FIXTURE_RESULT_FILE, caught ? "caught" : "missed");
      },
    );
  }
}
