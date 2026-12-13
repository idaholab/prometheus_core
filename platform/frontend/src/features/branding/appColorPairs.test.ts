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

/* The list of every color pair the app draws, which the Theme card's check
 * tests (PPLT-645): that it covers every color token in index.css, and that
 * each kind of pair fails, and names what to change, when it should. */
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { AA_MARK_RATIO, appColorFailures, appColorPairs, TOKEN_CHECKS } from "./appColorPairs";
import { AA_TEXT_RATIO } from "./contrast";
import {
  PLACEHOLDER_ORG_THEME,
  PLACEHOLDER_PRESET_COLORS,
  PLACEHOLDER_PROJECT_THEME,
} from "./themePlaceholders";
import type { ThemeMode } from "./themeTypes";

const MODES: ThemeMode[] = ["dark", "light"];

// Behavior: every color token index.css defines is in TOKEN_CHECKS, checked
// by a kind of pair or exempt with a reason, so a new token can't slip past
// the picker without someone deciding how a custom theme is checked on it.
test("every color token in index.css is checked or exempt with a reason", () => {
  const css = readFileSync(new URL("../../index.css", import.meta.url), "utf8");
  const tokens = new Set([...css.matchAll(/^\s*(--color-[a-z0-9-]+):/gm)].map((match) => match[1]));
  expect(tokens.size).toBeGreaterThan(40);
  const missing = [...tokens].filter((token) => !(token in TOKEN_CHECKS));
  expect(missing, "add each to TOKEN_CHECKS in appColorPairs.ts").toEqual([]);
  for (const [token, check] of Object.entries(TOKEN_CHECKS)) {
    if (typeof check === "object") expect(check.exempt.length, token).toBeGreaterThan(20);
  }
});

// Behavior: the app's own default, the placeholder project and every preset
// pass every pair in both sets, so a theme that ships never blocks Save.
test("the org theme, the placeholder project and every preset pass every pair", () => {
  const themes = {
    org: PLACEHOLDER_ORG_THEME,
    project: PLACEHOLDER_PROJECT_THEME,
    ...PLACEHOLDER_PRESET_COLORS,
  };
  for (const [name, colors] of Object.entries(themes)) {
    for (const mode of MODES) {
      expect(
        appColorFailures(appColorPairs(colors[mode], mode)).map((failure) => failure.name),
        `${name} ${mode}`,
      ).toEqual([]);
    }
  }
});

// Behavior: the list covers gray text, every tone's text and mark on every
// surface, text on tints, and text on the brand colors, at the right ratios.
test("the list has every kind of pair at its ratio", () => {
  const pairs = appColorPairs(PLACEHOLDER_PROJECT_THEME.dark, "dark");
  const ratio = (name: string) => pairs.find((pair) => pair.name === name)?.ratio;
  for (const surface of ["Page", "Panels", "Lines"]) {
    for (const gray of ["Text", "Muted text", "Subtle text"])
      expect(ratio(`${gray} on ${surface}`)).toBe(AA_TEXT_RATIO);
    for (const tone of ["Primary", "Secondary", "Neutral", "Info", "Success", "Warning", "Error"]) {
      expect(ratio(`${tone} text on ${surface}`), tone).toBe(AA_TEXT_RATIO);
      expect(ratio(`${tone} mark on ${surface}`), tone).toBe(AA_MARK_RATIO);
    }
  }
  expect(ratio("Warning text on its tint over Panels")).toBe(AA_TEXT_RATIO);
  expect(ratio("Subtle text on the error tint over Page")).toBe(AA_TEXT_RATIO);
  for (const fill of ["hover", "selected"])
    for (const surface of ["Page", "Panels"])
      expect(ratio(`Subtle text on the ${fill} fill over ${surface}`)).toBe(AA_TEXT_RATIO);
  for (const fill of ["Primary", "Secondary", "Accent", "Info", "Success", "Warning", "Error"])
    expect(ratio(`Text on ${fill}`), fill).toBe(AA_TEXT_RATIO);
  // Accent is decorative, so it isn't checked on the surfaces
  expect(pairs.some((pair) => pair.name.startsWith("Accent on"))).toBe(false);
});

// Behavior: a Panels far from Page fails gray text there, and the fix is Panels.
test("a gray Panels fails gray text on it, with Panels to change", () => {
  const colors = { ...PLACEHOLDER_PROJECT_THEME.dark, panels: "#808080" };
  const failures = appColorFailures(appColorPairs(colors, "dark"));
  expect(failures[0]).toMatchObject({ name: "Text on Panels", color: "panels", fix: "darker" });
  expect(failures.every((failure) => failure.color === "panels")).toBe(true);
});

// Behavior: a locked status color is worked out to pass, so a light theme's
// Lines that the app's own warning text would only just miss still passes.
test("locked status colors pass where the app's own would fall short", () => {
  const colors = { ...PLACEHOLDER_PROJECT_THEME.light, lines: "#C9D9DD" };
  const failures = appColorFailures(appColorPairs(colors, "light"));
  expect(failures.filter((failure) => /^(Info|Success|Warning|Error) /.test(failure.name))).toEqual([]);
});

// Behavior: an unlocked status color is drawn as picked, so one too dark to
// read fails, and the fix is that status color, lighter in dark.
test("an unlocked status color is checked as picked, with it as the color to change", () => {
  const failures = appColorFailures(
    appColorPairs(PLACEHOLDER_PROJECT_THEME.dark, "dark", { warning: "#5A4300" }),
  );
  expect(failures.length).toBeGreaterThan(0);
  expect(failures.every((failure) => failure.color === "warning" && failure.fix === "lighter")).toBe(true);
  expect(failures.map((failure) => failure.name)).toContain("Warning text on Page");
});
