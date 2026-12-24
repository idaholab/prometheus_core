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

/* The colors worked out for a theme (PPLT-645): each tone's text color reads
 * everywhere it's drawn, keeps its hue, and an unlocked status is used as
 * picked. */
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { AA_TEXT_RATIO, contrastRatio } from "./contrast";
import { hexToOklch } from "./linkedBase";
import {
  APP_NEUTRAL_TEXT,
  APP_STATUS_COLORS,
  inkBackgrounds,
  INK_TONES,
  isLocked,
  mix,
  nearestPassing,
  STATUS_TONES,
  workedOutColors,
} from "./themeColors";
import { PLACEHOLDER_ORG_THEME, PLACEHOLDER_PROJECT_THEME } from "./themePlaceholders";

/** index.css's value for a token in one theme block, as "#RRGGBB" when it's written as hex. */
function cssHex(theme: "dark" | "light", token: string): string | undefined {
  const css = readFileSync(new URL("../../index.css", import.meta.url), "utf8");
  const block = css.slice(css.indexOf(`name: "${theme}"`));
  return block.match(new RegExp(`${token}:\\s*(#[0-9a-fA-F]{6})`))?.[1]?.toUpperCase();
}

// Behavior: the app's own status and neutral text colors here match
// index.css where it writes them as hex, so a locked status starts from the
// app's color.
test("the app's status and neutral text colors match index.css where it writes hex", () => {
  for (const theme of ["dark", "light"] as const) {
    for (const [tone, hex] of Object.entries({
      ...APP_STATUS_COLORS[theme],
      neutral: APP_NEUTRAL_TEXT[theme],
    })) {
      const css = cssHex(theme, `--color-${tone}-(?:text|ink)`);
      if (css) expect(hex, `${theme} ${tone}`).toBe(css);
    }
  }
});

// Behavior: every tone's worked-out text color reads at 4.5 : 1 on every
// surface and on its own tint, in the org theme and the placeholder project.
test("each tone's text color reads on every surface and its tint", () => {
  for (const colors of [PLACEHOLDER_ORG_THEME, PLACEHOLDER_PROJECT_THEME]) {
    for (const mode of ["dark", "light"] as const) {
      const worked = workedOutColors(colors[mode], mode);
      for (const tone of INK_TONES) {
        for (const back of inkBackgrounds(colors[mode], worked.tone[tone])) {
          expect(contrastRatio(worked.ink[tone], back), `${mode} ${tone}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  }
});

// Behavior: a worked-out text color keeps its tone's hue, so a status still
// reads as itself; on a light page that pushes success darker, it stays green.
test("a worked-out text color keeps its hue", () => {
  const colors = { ...PLACEHOLDER_PROJECT_THEME.light, lines: "#B8C8CC" };
  const { ink } = workedOutColors(colors, "light");
  expect(ink.success).not.toBe(APP_STATUS_COLORS.light.success);
  // Within a few degrees: rounding to sRGB moves a dark color's hue a little
  expect(Math.abs(hexToOklch(ink.success)[2] - hexToOklch(APP_STATUS_COLORS.light.success)[2])).toBeLessThan(
    3,
  );
});

// Behavior: an unlocked status is drawn exactly as picked, even if it fails,
// so the check can see it; a locked one isn't.
test("an unlocked status is used as picked", () => {
  const worked = workedOutColors(PLACEHOLDER_PROJECT_THEME.dark, "dark", { error: "#400000" });
  expect(worked.ink.error).toBe("#400000");
  expect(worked.tone.error).toBe("#400000");
  expect(isLocked({ error: "#400000" }, "error")).toBe(false);
  expect(isLocked({ error: "#400000" }, "info")).toBe(true);
  expect(isLocked(undefined, "info")).toBe(true);
});

// Behavior: the search returns the color itself when it passes, and the end
// of the range when nothing does.
test("nearestPassing keeps a passing color, and returns the end when none passes", () => {
  expect(nearestPassing("#FFFFFF", () => ["#000000"], "lighter")).toBe("#FFFFFF");
  expect(nearestPassing("#808080", () => ["#FFFFFF"], "lighter")).toBe("#FFFFFF");
});

// Behavior: mix lays one color over another at a fraction, as the page paints it.
test("mix lays a color over another", () => {
  expect(mix("#FFFFFF", "#000000", 0.5)).toBe("#808080");
  expect(mix("#FF0000", "#0000FF", 0.1)).toBe("#1A00E6");
});

// Behavior (PPLT-678): on a mid-gray Panels no color of a status hue reads
// everywhere, so a worked-out status names Panels and is worked out for Page
// and Lines instead: it keeps its hue and reads there, in Light and in Dark.
// It never ends on the near-black or near-white the search runs out at.
test.each([
  ["light", "#5A5A5A"],
  ["dark", "#808080"],
] as const)("a status a surface blocks names it and still reads on the others in %s", (mode, panels) => {
  const colors = { ...PLACEHOLDER_PROJECT_THEME[mode], panels };
  const worked = workedOutColors(colors, mode);
  for (const tone of STATUS_TONES) {
    const ink = worked.ink[tone];
    expect(worked.blockedBy[tone], `${mode} ${tone}`).toBe("panels");
    const [lightness, chroma, hue] = hexToOklch(ink);
    expect(lightness, `${mode} ${tone} ${ink}`).toBeGreaterThan(0.2);
    expect(lightness, `${mode} ${tone} ${ink}`).toBeLessThan(0.95);
    expect(chroma, `${mode} ${tone} ${ink}`).toBeGreaterThan(0.05);
    expect(Math.abs(hue - hexToOklch(APP_STATUS_COLORS[mode][tone])[2]), `${mode} ${tone}`).toBeLessThan(5);
    for (const back of [colors.page, colors.lines, mix(ink, colors.page, 0.1)]) {
      expect(contrastRatio(ink, back), `${mode} ${tone} on ${back}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

// Behavior: a tone that reads, or one moved until it does, isn't blocked.
test("a status that reads names no surface", () => {
  for (const mode of ["dark", "light"] as const) {
    expect(workedOutColors(PLACEHOLDER_PROJECT_THEME[mode], mode).blockedBy).toEqual({});
  }
  expect(
    workedOutColors({ ...PLACEHOLDER_PROJECT_THEME.light, lines: "#B8C8CC" }, "light").blockedBy,
  ).toEqual({});
});

// Behavior: the blocked surface is the one that stops the hue, so a mid-gray Lines is named, not Panels.
test("a blocked status names the surface it reads worst on", () => {
  const colors = { ...PLACEHOLDER_PROJECT_THEME.light, lines: "#5A5A5A" };
  expect(workedOutColors(colors, "light").blockedBy.success).toBe("lines");
});

// Behavior: when two surfaces each stop the hue, the tone is worked out for
// Page, where the app's green already reads, so it keeps its own color.
test("a status two surfaces block keeps a color that reads on the rest", () => {
  const colors = { ...PLACEHOLDER_PROJECT_THEME.light, panels: "#5A5A5A", lines: "#6A6A6A" };
  const worked = workedOutColors(colors, "light");
  expect(worked.ink.success).toBe(APP_STATUS_COLORS.light.success);
  expect(worked.blockedBy.success).toMatch(/^(panels|lines)$/);
});

// Behavior: when the search's end fails on two surfaces (a dark gray Page and
// Panels under a light Lines), the tone is worked out for Lines, where the
// app's green already reads, and is named by the surface it reads worst on.
test("a status a dark Page and Panels block keeps a color that reads on Lines", () => {
  const colors = { ...PLACEHOLDER_PROJECT_THEME.light, page: "#3A3A3A", panels: "#3A3A3A" };
  const worked = workedOutColors(colors, "light");
  expect(worked.ink.success).toBe(APP_STATUS_COLORS.light.success);
  expect(worked.blockedBy.success).toBe("page");
});

// Behavior: a status two surfaces block is worked out for the third, so it
// reads there: a light gray Page under near-black Panels and Lines gets a
// darker green that reads on Page, not the app's own green.
test("a status two surfaces block is worked out for the surface left", () => {
  const colors = { ...PLACEHOLDER_PROJECT_THEME.light, page: "#9A9A9A", panels: "#202020", lines: "#101010" };
  const { ink } = workedOutColors(colors, "light");
  expect(ink.success).not.toBe(APP_STATUS_COLORS.light.success);
  expect(contrastRatio(ink.success, colors.page)).toBeGreaterThanOrEqual(AA_TEXT_RATIO);
});

// Behavior: only a surface that stops the hue is named. In Light, a light gray
// Page under a near-black Panels and Lines blocks the green on Panels and Lines,
// so Page, where the kept green reads worst, isn't the one named.
test("a status two surfaces block is named by one of them", () => {
  const colors = { ...PLACEHOLDER_PROJECT_THEME.light, page: "#9A9A9A", panels: "#202020", lines: "#101010" };
  expect(workedOutColors(colors, "light").blockedBy.success).toMatch(/^(panels|lines)$/);
});
