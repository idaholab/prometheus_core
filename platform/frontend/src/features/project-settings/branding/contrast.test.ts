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
  contrastFailureMessage,
  contrastFailures,
  contrastRatio,
  formatRatio,
  luminance,
  readableTextOn,
  readableTextOnAll,
  themeContrastPairs,
  themeTextColors,
} from "./contrast.ts";
import { PLACEHOLDER_ORG_THEME, PLACEHOLDER_PROJECT_THEME } from "./themePlaceholders.ts";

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

// Behavior: G′.6's failure example. White text on a Secondary of #E07B00 is
// 2.9 : 1, and the Alert says so in G′.6's words.
test("G′.6's example: text on Secondary at 2.9 : 1 fails and is named", () => {
  const failures = contrastFailures([
    { name: "Primary", text: "#FFFFFF", background: "#0E7490" },
    { name: "Secondary", text: "#FFFFFF", background: "#E07B00" },
  ]);
  expect(failures).toHaveLength(1);
  expect(failures[0]).toMatchObject({ name: "Secondary", text: "#FFFFFF", background: "#E07B00" });
  expect(failures[0].ratio).toBeCloseTo(3.0, 1);
  expect(contrastFailureMessage(failures[0])).toBe(
    "Text on Secondary is 2.9 : 1, below the 4.5 : 1 AA minimum. Pick a darker Secondary to save.",
  );
});

// Behavior: black text that fails asks for a lighter color, and a failure in
// the set not on screen says which set.
test("the message asks for lighter behind black text and names the other set", () => {
  const [failure] = contrastFailures([{ name: "Lines", text: "#000000", background: "#5A5A5A" }]);
  expect(contrastFailureMessage(failure, "light")).toBe(
    "In the light colors, text on Lines is 3.0 : 1, below the 4.5 : 1 AA minimum. Pick a lighter Lines to save.",
  );
});

// Behavior: exactly 4.5 passes, and a ratio just under it never reads as 4.5.
test("4.5 : 1 passes and a ratio just under it shows as 4.4", () => {
  expect(contrastFailures([{ name: "Page", text: "#FFFFFF", background: "#767676" }])).toEqual([]);
  expect(formatRatio(4.4999)).toBe("4.4");
  expect(formatRatio(2.999)).toBe("2.9");
  expect(formatRatio(21)).toBe("21.0");
});

// Behavior: a theme's pairs are its three surfaces then its three buttons,
// and the placeholder themes all pass.
test("a theme's pairs are its surfaces and buttons, and the placeholders pass", () => {
  expect(themeContrastPairs(PLACEHOLDER_PROJECT_THEME.dark).map((pair) => pair.name)).toEqual([
    "Page",
    "Panels",
    "Lines",
    "Primary",
    "Secondary",
    "Accent",
  ]);
  for (const theme of [PLACEHOLDER_PROJECT_THEME, PLACEHOLDER_ORG_THEME])
    for (const colors of [theme.dark, theme.light])
      expect(contrastFailures(themeContrastPairs(colors))).toEqual([]);
});

// Behavior: a Panels far from Page fails, though either alone would pass.
test("a Panels far from Page fails on the text the surfaces share", () => {
  const failures = contrastFailures(
    themeContrastPairs({ ...PLACEHOLDER_PROJECT_THEME.dark, panels: "#808080" }),
  );
  expect(failures.map((failure) => [failure.name, formatRatio(failure.ratio)])).toEqual([["Panels", "3.9"]]);
});
