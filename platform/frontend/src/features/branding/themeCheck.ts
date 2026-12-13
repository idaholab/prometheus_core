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

/* The Theme card's contrast check over a whole theme (PPLT-645): every pair
 * the app draws (appColorPairs.ts) in both sets, grouped by the color a
 * person changes to fix them, each group with a suggested color that passes.
 *
 * A suggestion is the nearest lightness of the same hue and chroma that
 * makes every one of that color's pairs pass and doesn't make any other pair
 * in the theme fail. When no lightness does, there's no suggestion, and the
 * warning says so and points to Reset to preset. Applying one is an ordinary
 * color edit, so the check runs again on its own. */
import { formatRatio } from "./contrast";
import {
  appColorFailures,
  appColorPairs,
  FIXABLE_NAMES,
  type AppColorFailure,
  type FixableColor,
} from "./appColorPairs";
import { withLinkedBase } from "./linkedBase";
import { shifted, STATUS_TONES } from "./themeColors";
import type { ProjectTheme, StatusTone, ThemeColors, ThemeMode } from "./themeTypes";

/** How many lightness steps a suggestion tries in each direction. */
const STEPS = 100;

/** One color to change in one set, the pairs it fails, and a color that fixes them. */
export interface ThemeProblem {
  mode: ThemeMode;
  color: FixableColor;
  /** The failing pairs, in the order the check lists them (gray text first). */
  failures: AppColorFailure[];
  /** The nearest color that passes every pair, or undefined when none does. */
  suggestion?: string;
  /**
   * Linked is on and the color is Panels or Lines, whose tiles are disabled:
   * the fix is a different Page or turning Linked off (applying the
   * suggestion turns it off).
   */
  linked?: boolean;
}

const isStatus = (color: FixableColor): color is StatusTone =>
  (STATUS_TONES as readonly string[]).includes(color);

/** The value of a fixable color in one set of a theme. */
export function colorValue(theme: ProjectTheme, mode: ThemeMode, color: FixableColor): string | undefined {
  return isStatus(color) ? theme.status?.[mode]?.[color] : theme.colors[mode][color];
}

/** `theme` with one color in one set set to `value`. */
export function withColor(
  theme: ProjectTheme,
  mode: ThemeMode,
  color: FixableColor,
  value: string,
): ProjectTheme {
  if (isStatus(color)) {
    return { ...theme, status: { ...theme.status, [mode]: { ...theme.status?.[mode], [color]: value } } };
  }
  return {
    ...theme,
    colors: { ...theme.colors, [mode]: { ...theme.colors[mode], [color]: value } as ThemeColors },
  };
}

/**
 * `theme` with a suggestion applied, as the editor applies it: with Linked
 * on, a new Page works out Panels and Lines from it, and a new Panels or
 * Lines turns Linked off for that set, since those tiles can't be set while
 * it's on. The search checks this theme, so what it suggests is what the
 * person gets.
 */
export function withSuggestion(
  theme: ProjectTheme,
  mode: ThemeMode,
  color: FixableColor,
  value: string,
): ProjectTheme {
  const next = withColor(theme, mode, color, value);
  if (!theme.linked[mode]) return next;
  if (color === "page") {
    return { ...next, colors: { ...next.colors, [mode]: withLinkedBase(next.colors[mode], mode) } };
  }
  if (color === "panels" || color === "lines") {
    return { ...next, linked: { ...next.linked, [mode]: false } };
  }
  return next;
}

/** Every failing pair in one set of a theme. */
export function setFailures(theme: ProjectTheme, mode: ThemeMode): AppColorFailure[] {
  return appColorFailures(appColorPairs(theme.colors[mode], mode, theme.status?.[mode]));
}

/** The failing pairs of `mode`, keyed by the color to change, in the order they first fail. */
function grouped(failures: AppColorFailure[]): Map<FixableColor, AppColorFailure[]> {
  const groups = new Map<FixableColor, AppColorFailure[]>();
  for (const failure of failures) groups.set(failure.color, [...(groups.get(failure.color) ?? []), failure]);
  return groups;
}

/**
 * The nearest color to `color`'s value in `mode` that fixes all its pairs
 * and breaks none: the first that works stepping away from the current
 * value, trying the fix's direction first at each distance, then the other.
 */
export function suggestColor(theme: ProjectTheme, mode: ThemeMode, color: FixableColor): string | undefined {
  const current = colorValue(theme, mode, color);
  if (!current) return undefined;
  const before = new Set(setFailures(theme, mode).map((failure) => failure.name));
  const passes = (candidate: string) => {
    const after = setFailures(withSuggestion(theme, mode, color, candidate), mode);
    // Nothing left for this color, and nothing new failing for any other
    return after.every((failure) => failure.color !== color && before.has(failure.name));
  };
  // The way the warning says to move it first, so the button agrees with the message
  const fix = setFailures(theme, mode).find((failure) => failure.color === color)?.fix ?? "lighter";
  for (let step = 1; step <= STEPS; step++) {
    for (const direction of [fix, fix === "lighter" ? "darker" : "lighter"] as const) {
      const candidate = shifted(current, direction, step / STEPS);
      if (candidate !== current && passes(candidate)) return candidate;
    }
  }
  return undefined;
}

/**
 * Every problem in a theme: the set on screen first, then the other, and in
 * each set one problem per color to change, with its suggestion.
 */
export function themeProblems(theme: ProjectTheme, shown: ThemeMode): ThemeProblem[] {
  const modes: ThemeMode[] = shown === "dark" ? ["dark", "light"] : ["light", "dark"];
  return modes.flatMap((mode) =>
    [...grouped(setFailures(theme, mode))].map(([color, failures]) => ({
      mode,
      color,
      failures,
      suggestion: suggestColor(theme, mode, color),
      ...(theme.linked[mode] && (color === "panels" || color === "lines") ? { linked: true } : {}),
    })),
  );
}

/**
 * What the warning says about a problem, in plain words first: "Text on
 * Panels is hard to read. Pick a darker Panels to save. (Contrast 3.9 : 1,
 * needs 4.5 : 1.)" A color with more than one failing pair adds how many
 * others, and a problem off screen says which set it's in. With Linked on,
 * Panels and Lines can't be set, so a problem on either says to change Page
 * or turn off Linked.
 */
export function problemMessage(problem: ThemeProblem, shown: ThemeMode): string {
  const [worst, ...rest] = problem.failures;
  const subject =
    problem.mode === shown
      ? worst.name
      : `In the ${problem.mode} colors, ${worst.name.charAt(0).toLowerCase()}${worst.name.slice(1)}`;
  const others =
    rest.length === 0
      ? ""
      : ` ${rest.length} other ${rest.length === 1 ? "pair fails" : "pairs fail"} on it too.`;
  const pick = problem.linked
    ? `Change Page, or turn off Linked and pick a ${worst.fix} ${FIXABLE_NAMES[problem.color]},`
    : `Pick a ${worst.fix} ${FIXABLE_NAMES[problem.color]}`;
  return `${subject} is hard to read. ${pick} to save. (Contrast ${formatRatio(worst.actual)} : 1, needs ${worst.ratio} : 1.)${others}`;
}
