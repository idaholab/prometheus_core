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

/* The whole-theme check (PPLT-645): problems grouped by the color to change,
 * each with a suggestion that passes and breaks nothing else, and the
 * messages the warning shows. */
import { expect, test } from "vitest";
import { hexToOklch, withLinkedBase } from "./linkedBase";
import {
  colorValue,
  problemMessage,
  setFailures,
  suggestColor,
  themeProblems,
  withColor,
} from "./themeCheck";
import { themeDraftReducer } from "./themeDraft";
import { shifted } from "./themeColors";
import { PLACEHOLDER_PROJECT_THEME } from "./themePlaceholders";
import type { ProjectTheme } from "./themeTypes";

const SAVED: ProjectTheme = {
  preset: "custom",
  linked: { dark: false, light: false },
  colors: PLACEHOLDER_PROJECT_THEME,
};

// Behavior: a theme that passes has no problems.
test("a passing theme has no problems", () => {
  expect(themeProblems(SAVED, "dark")).toEqual([]);
});

// Behavior: problems come one per color to change, the set on screen first,
// each with a suggestion that fixes all its pairs and breaks none.
test("problems group by color, shown set first, each with a passing suggestion", () => {
  const theme = withColor(withColor(SAVED, "dark", "panels", "#808080"), "light", "lines", "#5A5A5A");
  const problems = themeProblems(theme, "light");
  expect(problems.map((problem) => [problem.mode, problem.color])).toEqual([
    ["light", "lines"],
    ["dark", "panels"],
  ]);
  for (const problem of problems) {
    expect(problem.suggestion, problem.color).toMatch(/^#[0-9A-F]{6}$/);
    const fixed = withColor(theme, problem.mode, problem.color, problem.suggestion!);
    expect(setFailures(fixed, problem.mode).filter((failure) => failure.color === problem.color)).toEqual([]);
  }
});

// Behavior: a suggestion keeps the color's hue and only moves its lightness,
// as near the current value as works: one step nearer doesn't pass.
test("a suggestion keeps the hue and is the nearest lightness that passes", () => {
  const theme = withColor(SAVED, "dark", "panels", "#3F6A75");
  expect(setFailures(theme, "dark").length).toBeGreaterThan(0);
  const suggestion = suggestColor(theme, "dark", "panels")!;
  const [before, chroma, hue] = hexToOklch("#3F6A75");
  const [after, afterChroma, afterHue] = hexToOklch(suggestion);
  expect(after).toBeLessThan(before);
  expect(Math.abs(afterHue - hue)).toBeLessThan(3);
  expect(afterChroma).toBeCloseTo(chroma, 1);
  const nearer = shifted("#3F6A75", "darker", (before - after) / before - 0.02);
  expect(
    setFailures(withColor(theme, "dark", "panels", nearer), "dark").some((f) => f.color === "panels"),
  ).toBe(true);
});

// Behavior: a suggestion moves the way its warning says ("Pick a darker
// Panels"), so the button never offers the opposite of the message above it.
test("a suggestion moves the way its message says", () => {
  // A Panels too light for the dark set's text, and one too dark for the
  // light set's, so the two fixes go opposite ways
  for (const [mode, hex, fix] of [
    ["dark", "#D0D0D0", "darker"],
    ["light", "#2A2A2A", "lighter"],
  ] as const) {
    const theme = withColor(SAVED, mode, "panels", hex);
    const [problem] = themeProblems(theme, mode);
    expect(problem.failures[0].fix, mode).toBe(fix);
    const moved = hexToOklch(problem.suggestion!)[0] > hexToOklch(hex)[0] ? "lighter" : "darker";
    expect(moved, mode).toBe(fix);
  }
});

// Behavior: with Linked on, a Page suggestion is checked with Panels and Lines
// worked out from it, as applying it does, so it never leaves a failure on
// them. This light theme's Panels doesn't follow its Page yet (kept from a
// preset): checked against the old Panels, the suggestion left "Subtle text
// on the error tint over Panels" failing once applied.
test("a linked Page suggestion passes once applied, Panels and Lines included", () => {
  const theme: ProjectTheme = {
    ...SAVED,
    linked: { dark: false, light: true },
    colors: { ...SAVED.colors, light: { ...SAVED.colors.light, page: "#7F7F7F", panels: "#E0E0E0" } },
  };
  const page = themeProblems(theme, "light").find((p) => p.mode === "light" && p.color === "page")!;
  const applied = themeDraftReducer(
    { saved: theme, draft: theme, mode: "light" },
    { type: "suggestion", mode: "light", color: "page", value: page.suggestion! },
  );
  expect(setFailures(applied.draft, "light")).toEqual([]);
});

// Behavior: an unlocked status color that fails gets a suggestion in its own hue.
test("an unlocked status color gets a suggestion in its hue", () => {
  const theme: ProjectTheme = { ...SAVED, status: { dark: { warning: "#5A4300" } } };
  const [problem] = themeProblems(theme, "dark");
  expect(problem).toMatchObject({ mode: "dark", color: "warning" });
  expect(Math.abs(hexToOklch(problem.suggestion!)[2] - hexToOklch("#5A4300")[2])).toBeLessThan(3);
  expect(colorValue(withColor(theme, "dark", "warning", problem.suggestion!), "dark", "warning")).toBe(
    problem.suggestion,
  );
});

// Behavior: when no one color can fix it, there's no suggestion: a black
// Page with white Panels and Lines can't share one text color that reads.
test("no suggestion when changing that one color can't fix it", () => {
  const theme = withColor(
    withColor(withColor(SAVED, "dark", "page", "#000000"), "dark", "panels", "#FFFFFF"),
    "dark",
    "lines",
    "#FFFFFF",
  );
  const problems = themeProblems(theme, "dark");
  expect(problems.length).toBeGreaterThan(0);
  expect(problems.every((problem) => problem.suggestion === undefined)).toBe(true);
  // A locked status color has no value of the person's own to suggest from
  expect(suggestColor(SAVED, "dark", "success")).toBeUndefined();
});

// Behavior: the message names the first failing pair in plain words, the
// color to change and which way, the ratio, how many others fail on it, and
// the set when it isn't the one shown.
test("the message is plain words first, then the ratio and the count", () => {
  const theme = withColor(SAVED, "dark", "panels", "#808080");
  const [problem] = themeProblems(theme, "dark");
  expect(problemMessage(problem, "dark")).toMatch(
    /^Text on Panels is hard to read\. Pick a darker Panels to save\. \(Contrast 3\.9 : 1, needs 4\.5 : 1\.\) \d+ other pairs fail on it too\.$/,
  );
  expect(problemMessage(problem, "light")).toMatch(/^In the dark colors, text on Panels is hard to read\./);
  expect(problemMessage({ ...problem, failures: problem.failures.slice(0, 1) }, "dark")).toMatch(
    /needs 4\.5 : 1\.\)$/,
  );
  expect(problemMessage({ ...problem, failures: problem.failures.slice(0, 2) }, "dark")).toMatch(
    /1 other pair fails on it too\.$/,
  );
});

// Behavior: with Linked on, Panels and Lines can't be set, so a problem on
// either says to change Page or turn off Linked, never to pick a tile that's
// disabled. A Page of #7F7F7F is one such case. A darker gray, #5A5A5A, fails on
// Lines the same way with a third of the pairs, which keeps the suggestion
// search, the slow part, quick.
test("with Linked on, a Lines problem says to change Page or turn off Linked", () => {
  const mode = "dark";
  const colors = withLinkedBase({ ...PLACEHOLDER_PROJECT_THEME[mode], page: "#5A5A5A" }, mode);
  const unlinked: ProjectTheme = { ...SAVED, colors: { ...SAVED.colors, [mode]: colors } };
  const linked: ProjectTheme = { ...unlinked, linked: { ...SAVED.linked, [mode]: true } };

  const problems = themeProblems(linked, mode).filter((problem) => problem.mode === mode);
  const lines = problems.find((problem) => problem.color === "lines")!;
  expect(lines.linked).toBe(true);
  expect(problems.find((problem) => problem.color === "page")!.linked).toBeUndefined();
  expect(problemMessage(lines, mode)).toMatch(
    /^.* is hard to read\. Change Page, or turn off Linked and pick a (lighter|darker) Lines, to save\. \(Contrast /,
  );
  for (const problem of problems.filter((p) => p.color === "panels" || p.color === "lines"))
    expect(problemMessage(problem, mode)).not.toMatch(/^[^(]*Pick a/);
  // Linked off: the same colors fail on Lines, and the message says to pick one
  const offFailures = setFailures(unlinked, mode).filter((failure) => failure.color === "lines");
  expect(offFailures.length).toBeGreaterThan(0);
  expect(problemMessage({ mode, color: "lines", failures: offFailures }, mode)).toMatch(
    /Pick a (lighter|darker) Lines to save\./,
  );
});

// Behavior: the same holds in the light set, checked without the suggestion
// search, since only Linked decides what the line says.
test("in the light set too, a linked Lines problem says to change Page", () => {
  const mode = "light";
  const colors = withLinkedBase({ ...PLACEHOLDER_PROJECT_THEME[mode], page: "#7F7F7F" }, mode);
  const theme: ProjectTheme = { ...SAVED, colors: { ...SAVED.colors, [mode]: colors } };
  const failures = setFailures(theme, mode).filter((failure) => failure.color === "lines");
  expect(failures.length).toBeGreaterThan(0);
  expect(problemMessage({ mode, color: "lines", failures, linked: true }, mode)).toMatch(
    /Change Page, or turn off Linked and pick a (lighter|darker) Lines, to save\./,
  );
});
