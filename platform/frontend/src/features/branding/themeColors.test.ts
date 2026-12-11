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
import { contrastRatio } from "./contrast";
import { hexToOklch } from "./linkedBase";
import {
  APP_NEUTRAL_TEXT,
  APP_STATUS_COLORS,
  inkBackgrounds,
  INK_TONES,
  isLocked,
  mix,
  nearestPassing,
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
