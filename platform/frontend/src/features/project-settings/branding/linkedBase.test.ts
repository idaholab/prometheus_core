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

/* The Linked rule: Panels and Lines step down from Page in OKLCH lightness
 * by the same amounts index.css steps base-200 and base-300 from base-100. */
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parseThemeTokens, tokenValue } from "@/dev/design-tokens/themeTokens";
import {
  followsLinkedRule,
  hexToOklch,
  LINKED_STEPS,
  linkedBase,
  oklchToHex,
  withLinkedBase,
} from "./linkedBase.ts";
import { PLACEHOLDER_PRESET_COLORS, PLACEHOLDER_PROJECT_THEME } from "./themePlaceholders.ts";

const lightness = (hex: string) => hexToOklch(hex)[0];

// Behavior: the steps are the app's own, read from index.css, so the rule
// keeps the app's relationship between base-100, base-200 and base-300.
test("the steps match index.css's base-100 to base-200 and base-300 in both themes", () => {
  const css = readFileSync(new URL("../../../index.css", import.meta.url), "utf8");
  const tokens = parseThemeTokens(css);
  const percent = (theme: string, name: string) =>
    Number.parseFloat(/oklch\(([\d.]+)%/.exec(tokenValue(tokens, theme, name)!)![1]) / 100;
  for (const mode of ["dark", "light"] as const) {
    const base100 = percent(mode, "--color-base-100");
    expect(LINKED_STEPS[mode].panels).toBeCloseTo(base100 - percent(mode, "--color-base-200"), 6);
    expect(LINKED_STEPS[mode].lines).toBeCloseTo(base100 - percent(mode, "--color-base-300"), 6);
  }
});

// Behavior: the conversion round-trips and gets black and white right.
test("OKLCH conversion round-trips sRGB colors", () => {
  expect(hexToOklch("#000000")[0]).toBe(0);
  expect(hexToOklch("#FFFFFF")[0]).toBeCloseTo(1, 6);
  for (const hex of ["#0B1416", "#F5FAFB", "#4F46E5", "#F59E0B", "#808080"])
    expect(oklchToHex(hexToOklch(hex))).toBe(hex);
  // Outside sRGB clips to it
  expect(oklchToHex([0.7, 0.4, 145])).toMatch(/^#[0-9A-F]{6}$/);
});

// Behavior: Panels and Lines are Page darkened by the mode's steps, keeping
// its hue, in both themes. The app's own base-100 gives its own base-200
// and base-300 (to one step of rounding).
test("Panels and Lines step down from Page by the mode's lightness steps", () => {
  expect(linkedBase("#0B1416", "dark")).toEqual({ panels: "#060F11", lines: "#020809" });
  expect(linkedBase("#F5FAFB", "light")).toEqual({ panels: "#EEF3F4", lines: "#E1E6E7" });
  for (const [page, mode] of [
    ["#0F172A", "dark"],
    ["#F8FAFC", "light"],
  ] as const) {
    const { panels, lines } = linkedBase(page, mode);
    expect(lightness(page) - lightness(panels)).toBeCloseTo(LINKED_STEPS[mode].panels, 2);
    expect(lightness(page) - lightness(lines)).toBeCloseTo(LINKED_STEPS[mode].lines, 2);
    expect(hexToOklch(panels)[2]).toBeCloseTo(hexToOklch(page)[2], -1);
  }
  // The app's dark base-100 gives within a shade of its base-200 and base-300
  expect(linkedBase("#0F172A", "dark")).toEqual({ panels: "#0A1124", lines: "#040A1B" });
});

// Behavior: a Page too dark to step down stops at black.
test("a step below black stops at black", () => {
  expect(linkedBase("#000000", "dark")).toEqual({ panels: "#000000", lines: "#000000" });
  expect(linkedBase("#FFFFFF", "light")).toEqual({ panels: "#F8F8F8", lines: "#EBEBEB" });
});

// Behavior: withLinkedBase replaces only Panels and Lines, and
// followsLinkedRule says whether colors already match the rule.
test("withLinkedBase sets only Panels and Lines, and followsLinkedRule checks them", () => {
  const colors = PLACEHOLDER_PROJECT_THEME.dark;
  const linked = withLinkedBase(colors, "dark");
  expect(linked).toEqual({ ...colors, panels: "#060F11", lines: "#020809" });
  expect(followsLinkedRule(linked, "dark")).toBe(true);
  expect(followsLinkedRule(colors, "dark")).toBe(false);
});

// Behavior: the Graphite and Lab green presets follow the rule in both sets.
test("the Graphite and Lab green presets follow the Linked rule", () => {
  for (const preset of ["graphite", "lab-green"])
    for (const mode of ["dark", "light"] as const)
      expect(followsLinkedRule(PLACEHOLDER_PRESET_COLORS[preset][mode], mode)).toBe(true);
});
