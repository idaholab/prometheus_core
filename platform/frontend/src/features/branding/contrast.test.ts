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
  brandTextColor,
  brandTextColors,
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
import { hexToOklch, withLinkedBase } from "./linkedBase.ts";
import {
  PLACEHOLDER_ORG_THEME,
  PLACEHOLDER_PRESET_COLORS,
  PLACEHOLDER_PROJECT_THEME,
} from "./themePlaceholders.ts";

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
// 2.9 : 1. The Alert says so in plain words first, then the ratio.
test("G′.6's example: text on Secondary at 2.9 : 1 fails and is named", () => {
  const failures = contrastFailures([
    { name: "Text on Primary", color: "primary", fix: "darker", text: "#FFFFFF", background: "#0E7490" },
    { name: "Text on Secondary", color: "secondary", fix: "darker", text: "#FFFFFF", background: "#E07B00" },
  ]);
  expect(failures).toHaveLength(1);
  expect(failures[0]).toMatchObject({ name: "Text on Secondary", text: "#FFFFFF", background: "#E07B00" });
  expect(failures[0].ratio).toBeCloseTo(3.0, 1);
  expect(contrastFailureMessage(failures[0])).toBe(
    "Text on Secondary is hard to read. Pick a darker Secondary to save. (Contrast 2.9 : 1, needs 4.5 : 1.)",
  );
});

// Behavior: black text that fails asks for a lighter color, and a failure in
// the set not on screen says which set.
test("the message asks for lighter behind black text and names the other set", () => {
  const [failure] = contrastFailures([
    { name: "Text on Lines", color: "lines", fix: "lighter", text: "#000000", background: "#5A5A5A" },
  ]);
  expect(contrastFailureMessage(failure, "light")).toBe(
    "In the light colors, text on Lines is hard to read. Pick a lighter Lines to save. (Contrast 3.0 : 1, needs 4.5 : 1.)",
  );
});

// Behavior: exactly 4.5 passes, and a ratio just under it never reads as 4.5.
test("4.5 : 1 passes and a ratio just under it shows as 4.4", () => {
  expect(
    contrastFailures([
      { name: "Text on Page", color: "page", fix: "darker", text: "#FFFFFF", background: "#767676" },
    ]),
  ).toEqual([]);
  expect(formatRatio(4.4999)).toBe("4.4");
  expect(formatRatio(2.999)).toBe("2.9");
  expect(formatRatio(21)).toBe("21.0");
});

// Behavior: a theme's pairs are its three surfaces, its three buttons, then
// Primary and Secondary as text on Page and Panels.
test("a theme's pairs are its surfaces, its buttons and its brand colors as text", () => {
  expect(themeContrastPairs(PLACEHOLDER_PROJECT_THEME.dark, "dark").map((pair) => pair.name)).toEqual([
    "Text on Page",
    "Text on Panels",
    "Text on Lines",
    "Text on Primary",
    "Text on Secondary",
    "Text on Accent",
    "Primary as text on Page",
    "Primary as text on Panels",
    "Secondary as text on Page",
    "Secondary as text on Panels",
  ]);
});

// Behavior: every placeholder theme and preset passes in both sets, brand
// text included, so none of them opens or is picked already blocked.
test("every placeholder theme and preset passes in both sets", () => {
  const themes = {
    org: PLACEHOLDER_ORG_THEME,
    project: PLACEHOLDER_PROJECT_THEME,
    ...PLACEHOLDER_PRESET_COLORS,
  };
  for (const [name, theme] of Object.entries(themes))
    for (const mode of ["dark", "light"] as const)
      expect(contrastFailures(themeContrastPairs(theme[mode], mode)), `${name}, ${mode}`).toEqual([]);
});

// Behavior: a brand color that already reads on Page and Panels is its own
// text color.
test("a brand color that reads as text is kept as it is", () => {
  expect(brandTextColor("#F59E0B", ["#0B1416", "#081012"], "dark")).toBe("#F59E0B");
  expect(brandTextColor("#0E7490", ["#F5FAFB", "#EAF3F5"], "light")).toBe("#0E7490");
});

// Behavior: the review's example. The org's indigo #4F46E5 is 2.8 : 1 on the
// dark Page, so its text is a lighter indigo that passes, with the same hue;
// in light it's darkened instead.
test("a brand color too dark for a dark Page is lightened, keeping its hue", () => {
  const surfaces = [PLACEHOLDER_ORG_THEME.dark.page, PLACEHOLDER_ORG_THEME.dark.panels];
  expect(contrastRatio("#4F46E5", surfaces[0])).toBeLessThan(AA_TEXT_RATIO);
  const text = brandTextColor("#4F46E5", surfaces, "dark");
  for (const surface of surfaces) expect(contrastRatio(text, surface)).toBeGreaterThanOrEqual(AA_TEXT_RATIO);
  expect(hexToOklch(text)[0]).toBeGreaterThan(hexToOklch("#4F46E5")[0]);
  // Same hue, within what rounding to 8-bit channels moves it
  expect(Math.abs(hexToOklch(text)[2] - hexToOklch("#4F46E5")[2])).toBeLessThan(2);

  const light = brandTextColor("#10B981", ["#F4FBF8", "#EDF4F1"], "light");
  expect(contrastRatio(light, "#F4FBF8")).toBeGreaterThanOrEqual(AA_TEXT_RATIO);
  expect(hexToOklch(light)[0]).toBeLessThan(hexToOklch("#10B981")[0]);
});

// Behavior: when no text of that hue can read (a dark-mode Page that's a
// mid gray, where neither the indigo nor white reaches 4.5 : 1), the check
// reports it and says to darken the surface, so Save
// stays blocked.
test("a surface no brand text can read on fails and asks for a darker surface", () => {
  const colors = { ...PLACEHOLDER_ORG_THEME.dark, page: "#9CA3AF", panels: "#9CA3AF", lines: "#9CA3AF" };
  const failures = contrastFailures(themeContrastPairs(colors, "dark"));
  expect(failures.map((failure) => failure.name)).toContain("Primary as text on Page");
  const failure = failures.find((f) => f.name === "Primary as text on Page")!;
  expect(contrastFailureMessage(failure)).toMatch(
    /^Primary as text on Page is hard to read\. Pick a darker Page to save\. \(Contrast .* : 1, needs 4\.5 : 1\.\)$/,
  );
  // The lightest of that hue, which still doesn't read
  const text = brandTextColors(colors, "dark").primary;
  expect(hexToOklch(text)[0]).toBeGreaterThan(0.9);
  expect(contrastRatio(text, colors.page)).toBeLessThan(AA_TEXT_RATIO);
});

// Behavior: a Panels far from Page fails, though either alone would pass.
test("a Panels far from Page fails on the text the surfaces share", () => {
  const failures = contrastFailures(
    themeContrastPairs({ ...PLACEHOLDER_PROJECT_THEME.dark, panels: "#808080" }, "dark"),
  );
  expect(failures.map((failure) => [failure.name, formatRatio(failure.ratio)])[0]).toEqual([
    "Text on Panels",
    "3.9",
  ]);
  // Page itself is fine; only pairs on the gray Panels fail
  expect(failures.every((failure) => failure.background === "#808080")).toBe(true);
});

// Behavior: with Linked on, Panels and Lines can't be set, so a failure on
// either names Page, the color that sets them, and says Linked can go off.
// Max's example: Page #7F7F7F gives a Lines black text can't read on.
for (const mode of ["dark", "light"] as const) {
  test(`with Linked on, a Lines failure says to change Page (${mode})`, () => {
    const colors = withLinkedBase({ ...PLACEHOLDER_PROJECT_THEME[mode], page: "#7F7F7F" }, mode);
    const linked = contrastFailures(themeContrastPairs(colors, mode, true));
    const lines = linked.find((failure) => failure.name === "Text on Lines")!;
    expect(lines.color).toBe("page");
    expect(contrastFailureMessage(lines)).toMatch(
      /^Text on Lines is hard to read\. Pick a lighter Page or turn off Linked to save\. \(Contrast 4\.\d : 1, needs 4\.5 : 1\.\)$/,
    );
    // Nothing points at a color the person can't set
    expect(linked.every((failure) => failure.color !== "panels" && failure.color !== "lines")).toBe(true);

    // With Linked off the same colors name Lines itself
    const unlinked = contrastFailures(themeContrastPairs(colors, mode));
    expect(unlinked.find((failure) => failure.name === "Text on Lines")!.color).toBe("lines");
  });
}
