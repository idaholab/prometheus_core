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

/* How a screen scan's result is judged against the known issues
 * (e2e/full/a11y.known-issues.ts). Used by e2e/full/a11y.spec.ts, and kept here
 * so Vitest can test it without a browser.
 *
 * A serious or critical violation fails the scan unless a known issue lists it,
 * for that screen and theme, with exactly as many elements as axe found. More
 * elements is a new problem. Fewer, or none, means something was fixed, and
 * fails too, so the entry is lowered or removed and the problem can't come back
 * unnoticed. Moderate and minor violations are reported, not judged. */
import type { A11yTheme } from "./a11yConfig";

/** The impacts that fail CI. */
export const FAILING_IMPACTS = ["serious", "critical"] as const;

/** A violation that exists today, with the backlog item that fixes it. */
export interface KnownIssue {
  /** The axe rule id. */
  rule: string;
  /** The screens it's on, by sidebar link (screens.ts), or "all" for one in the shell. */
  screens: readonly string[] | "all";
  themes: readonly A11yTheme[];
  /** How many elements break the rule on each of those screens. */
  elements: number;
  /** The backlog item that fixes it, such as "PPLT-123". */
  ticket: string;
  /** What's wrong and where, for whoever fixes it. */
  note: string;
}

/** One violation as axe reports it, reduced to what's judged. */
export interface FoundViolation {
  rule: string;
  impact: string | null | undefined;
  /** The elements that break it, as axe's selectors, for the failure message. */
  targets: string[];
}

const TICKET = /^PPLT-\d+$/;

/** Problems with the list itself, whatever the scans find. */
export function checkKnownIssues(issues: readonly KnownIssue[], screens: readonly string[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const issue of issues) {
    const what = `known issue ${issue.rule}`;
    if (!TICKET.test(issue.ticket))
      problems.push(`${what}: ticket "${issue.ticket}" isn't a backlog item like PPLT-123`);
    if (issue.elements < 1) problems.push(`${what}: elements must be at least 1`);
    if (issue.themes.length === 0) problems.push(`${what}: lists no theme`);
    const on = issue.screens === "all" ? screens : issue.screens;
    for (const screen of on) {
      if (!screens.includes(screen)) problems.push(`${what}: no screen named "${screen}"`);
      for (const theme of issue.themes) {
        const key = `${issue.rule} ${screen} ${theme}`;
        if (seen.has(key)) problems.push(`${what}: listed twice for ${screen} in ${theme}`);
        seen.add(key);
      }
    }
  }
  return problems;
}

/** How many elements the known issues allow, by rule, on one screen in one theme. */
export function knownCounts(
  issues: readonly KnownIssue[],
  screen: string,
  theme: A11yTheme,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    if ((issue.screens === "all" || issue.screens.includes(screen)) && issue.themes.includes(theme)) {
      counts.set(issue.rule, (counts.get(issue.rule) ?? 0) + issue.elements);
    }
  }
  return counts;
}

const fails = (impact: FoundViolation["impact"]) =>
  (FAILING_IMPACTS as readonly string[]).includes(impact ?? "");

/** What's wrong with one scan: new problems, and known ones that are gone or
 * smaller. Empty when the scan matches the list. */
export function judgeScan(
  found: readonly FoundViolation[],
  issues: readonly KnownIssue[],
  screen: string,
  theme: A11yTheme,
): string[] {
  const known = knownCounts(issues, screen, theme);
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const violation of found) {
    if (!fails(violation.impact)) continue;
    seen.add(violation.rule);
    const allowed = known.get(violation.rule) ?? 0;
    const count = violation.targets.length;
    if (count > allowed) {
      const where = violation.targets.join(", ");
      problems.push(
        allowed === 0
          ? `new ${violation.impact} violation ${violation.rule} on ${count} element(s): ${where}`
          : `${violation.rule} is on ${count} element(s), more than the ${allowed} known: ${where}`,
      );
    } else if (count < allowed) {
      problems.push(
        `${violation.rule} is on ${count} element(s), fewer than the ${allowed} known: lower or remove its known issue`,
      );
    }
  }
  for (const rule of known.keys()) {
    if (!seen.has(rule))
      problems.push(`${rule} no longer happens here: remove it from the known issues for this screen`);
  }
  return problems;
}
