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

/* The WCAG 2.1 contrast math behind the Theme card: text colors, the AA
 * check that blocks saving, and the Alert's wording. */
import { expect, test } from "vitest";
import {
  AA_TEXT_RATIO,
  contrastRatio,
  formatRatio,
  luminance,
  readableTextOn,
  readableTextOnAll,
  themeTextColors,
} from "./contrast.ts";
import { PLACEHOLDER_PROJECT_THEME } from "./themePlaceholders.ts";

// Behavior: luminance runs from 0 for black to 1 for white, with WCAG's
// linear segment for very dark channels.
test("luminance is 0 for black, 1 for white, and linear for very dark channels", () => {
  expect(luminance("#000000")).toBe(0);
  expect(luminance("#FFFFFF")).toBeCloseTo(1, 5);
  expect(luminance("#0A0A0A")).toBeCloseTo(10 / 255 / 12.92, 6);
});

// Behavior: the ratio matches WCAG's published values and doesn't depend on
// which color is the text.
test("contrast ratio matches WCAG and is the same either way round", () => {
  expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
  expect(contrastRatio("#777777", "#FFFFFF")).toBeCloseTo(4.48, 2);
  expect(contrastRatio("#FFFFFF", "#0E7490")).toBeCloseTo(contrastRatio("#0E7490", "#FFFFFF"), 10);
  expect(contrastRatio("#0E7490", "#0E7490")).toBe(1);
});

// Behavior: text on a color is black or white, whichever reads better, so
// the placeholder Primary gets white and Secondary black, both passing AA.
test("text on a color is black or white, whichever reads better", () => {
  expect(readableTextOn("#0E7490")).toBe("#FFFFFF");
  expect(readableTextOn("#F59E0B")).toBe("#000000");
  expect(readableTextOn("#0B1416")).toBe("#FFFFFF");
  expect(readableTextOn("#FFFFFF")).toBe("#000000");
  expect(contrastRatio(readableTextOn("#0E7490"), "#0E7490")).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(readableTextOn("#F59E0B"), "#F59E0B")).toBeGreaterThanOrEqual(4.5);
});

// Behavior: on a single color the better of black and white always passes
// AA, which is why only surfaces sharing a text color can fail.
test("the better of black and white passes AA on any one color", () => {
  for (let v = 0; v < 256; v++) {
    const gray = `#${v.toString(16).padStart(2, "0").repeat(3)}`;
    expect(contrastRatio(readableTextOn(gray), gray)).toBeGreaterThanOrEqual(AA_TEXT_RATIO);
  }
});

// Behavior: text shared by several surfaces is picked for the worst of them.
test("shared text is black or white, whichever reads better on the worst surface", () => {
  expect(readableTextOnAll(["#0B1416", "#808080"])).toBe("#FFFFFF");
  expect(readableTextOnAll(["#F5FAFB", "#6B6B6B"])).toBe("#000000");
  expect(readableTextOnAll(["#FFFFFF"])).toBe(readableTextOn("#FFFFFF"));
});

// Behavior: the three surfaces share one text color and each brand color
// gets its own.
test("the surfaces share one text color and each brand color has its own", () => {
  expect(themeTextColors(PLACEHOLDER_PROJECT_THEME.dark)).toEqual({
    page: "#FFFFFF",
    panels: "#FFFFFF",
    lines: "#FFFFFF",
    primary: "#FFFFFF",
    secondary: "#000000",
    accent: "#FFFFFF",
  });
  expect(themeTextColors(PLACEHOLDER_PROJECT_THEME.light).page).toBe("#000000");
});

// Behavior: a ratio shows to one decimal, rounded down, so a failing
// ratio just under 4.5 never reads as 4.5.
test("a ratio just under 4.5 : 1 shows as 4.4", () => {
  expect(formatRatio(4.4999)).toBe("4.4");
  expect(formatRatio(2.999)).toBe("2.9");
  expect(formatRatio(21)).toBe("21.0");
});
