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

/* SegmentedChoice in a real browser, with the app's CSS: the selected option
 * stands out in both looks (Figma F′.4, G′.6), text passes contrast, the
 * keyboard focus ring shows, and a long chip row wraps.
 * SegmentedChoice.dom.test.tsx covers names, selection and keys. */
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
// The real keyboard (Playwright), so CSS :focus-visible applies
import { userEvent } from "vitest/browser";
import { contrastRatio, layered, setTheme, THEMES, token, TRANSPARENT } from "@/test/browserColors";
import { SegmentedChoice } from "./SegmentedChoice.tsx";

const PRESETS = [
  { value: "prometheus", label: "Prometheus (default)", swatches: ["#4f46e5", "#0ea5e9", "#1e1b4b"] },
  { value: "graphite", label: "Graphite", swatches: ["#64748b", "#94a3b8", "#1e293b"] },
  { value: "custom", label: "Custom…" },
];

const MODES = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
];

/** The painted box of an option: its label, which wraps the hidden radio. */
const option = (name: string) => screen.getByRole("radio", { name }).closest("label")!;
const style = (name: string) => getComputedStyle(option(name));

beforeEach(() => setTheme("dark"));

for (const theme of THEMES) {
  // Behavior: the selected chip has a primary-mark border (3:1 in both
  // themes), the strong primary tint (the level FilterChips and the Tabs
  // badge use) and semibold text; the others keep a line-strong border on
  // the panel color, which shows on every surface, and medium text. Text stays the ordinary text color and
  // passes 4.5:1 on the tint over every surface the chips can sit on.
  test(`the selected chip stands out (${theme} theme)`, () => {
    setTheme(theme);
    render(<SegmentedChoice options={PRESETS} value="graphite" onChange={() => {}} label="Preset" />);
    const selected = style("Graphite");
    const other = style("Custom…");

    expect(selected.borderColor).toBe(token("primary-mark"));
    expect(selected.backgroundColor).toBe(token("tint-primary-strong"));
    expect(selected.color).toBe(token("base-content"));
    for (const surface of ["base-100", "base-200", "base-300"]) {
      expect(
        contrastRatio(selected.color, layered(token(surface), selected.backgroundColor)),
      ).toBeGreaterThanOrEqual(4.5);
    }
    expect(Number(selected.fontWeight)).toBe(600);

    // The strong line, as other control outlines use, so an unselected chip's
    // edge still shows on a base-300 surface (its fill shows under its border)
    expect(other.borderColor).toBe(token("line-strong"));
    expect(layered(other.backgroundColor, other.borderColor)).not.toBe(layered(token("base-300")));
    expect(other.borderColor).not.toBe(selected.borderColor);
    expect(other.backgroundColor).toBe(token("base-100"));
    expect(Number(other.fontWeight)).toBe(500);
    expect(contrastRatio(other.color, token("base-100"))).toBeGreaterThanOrEqual(4.5);
  });

  // Behavior: in the segmented look the selected segment is raised onto the
  // panel color with a faint border and semibold text; the others sit flat on
  // the track with dimmed text that still passes 4.5:1 on it.
  test(`the selected segment is raised (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <SegmentedChoice
        options={MODES}
        value="dark"
        onChange={() => {}}
        label="Colors for"
        variant="segmented"
      />,
    );
    const track = getComputedStyle(screen.getByRole("radiogroup", { name: "Colors for" }));
    const selected = style("Dark");
    const other = style("Light");

    expect(track.backgroundColor).toBe(token("base-300"));
    expect(selected.backgroundColor).toBe(token("base-100"));
    expect(selected.borderColor).toBe(token("line"));
    expect(Number(selected.fontWeight)).toBe(600);
    expect(contrastRatio(selected.color, token("base-100"))).toBeGreaterThanOrEqual(4.5);

    expect(other.backgroundColor).toBe(TRANSPARENT);
    expect(other.borderColor).toBe(TRANSPARENT);
    expect(Number(other.fontWeight)).toBe(500);
    expect(contrastRatio(other.color, token("base-300"))).toBeGreaterThanOrEqual(4.5);
  });
}

// Behavior: the selected chip's border passes 3:1 against the page in both
// themes, so the selection reads without relying on the bold text alone.
for (const theme of THEMES) {
  test(`the selected chip's border passes 3:1 (${theme} theme)`, () => {
    setTheme(theme);
    render(<SegmentedChoice options={PRESETS} value="graphite" onChange={() => {}} label="Preset" />);
    expect(contrastRatio(style("Graphite").borderColor, token("base-100"))).toBeGreaterThanOrEqual(3);
  });
}

// Behavior: the colored dots are 14px circles overlapping each other a little,
// as in Figma.
test("swatch dots are small overlapping circles", () => {
  render(<SegmentedChoice options={PRESETS} value="graphite" onChange={() => {}} label="Preset" />);
  const dots = Array.from(screen.getAllByTestId("swatches")[0].children) as HTMLElement[];
  const boxes = dots.map((dot) => dot.getBoundingClientRect());
  for (const box of boxes) {
    expect(box.width).toBe(14);
    expect(box.height).toBe(14);
  }
  expect(boxes[1].left).toBeLessThan(boxes[0].right);
  expect(Number.parseFloat(getComputedStyle(dots[0]).borderTopLeftRadius)).toBeGreaterThanOrEqual(7);
});

// Behavior: focusing the group from the keyboard draws a primary-mark ring
// around the selected option, and the ring follows the arrow keys.
test("a keyboard focus ring shows on the focused option", async () => {
  render(
    <>
      <button type="button">Before</button>
      <SegmentedChoice
        options={MODES}
        value="dark"
        onChange={() => {}}
        label="Colors for"
        variant="segmented"
      />
    </>,
  );
  expect(style("Dark").outlineStyle).toBe("none");
  screen.getByRole("button", { name: "Before" }).focus();
  await userEvent.keyboard("{Tab}");
  expect(screen.getByRole("radio", { name: "Dark" })).toHaveFocus();
  expect(style("Dark").outlineStyle).toBe("solid");
  expect(style("Dark").outlineColor).toBe(token("primary-mark"));
});

// Behavior: a chip row too long for its container wraps instead of
// overflowing it; the segmented track stays one compact row.
test("a long chip row wraps within its container", () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ value: String(i), label: `Preset ${i}` }));
  render(
    <div style={{ width: 260 }}>
      <SegmentedChoice options={many} value="0" onChange={() => {}} label="Many" />
    </div>,
  );
  expect(screen.getByRole("radiogroup", { name: "Many" }).scrollWidth).toBeLessThanOrEqual(260);
  const tops = new Set(many.map(({ label }) => Math.round(option(label).getBoundingClientRect().top)));
  expect(tops.size).toBeGreaterThan(1);
});

test("the segmented track is only as wide as its segments", () => {
  render(
    <div style={{ width: 600 }}>
      <SegmentedChoice
        options={MODES}
        value="dark"
        onChange={() => {}}
        label="Colors for"
        variant="segmented"
      />
    </div>,
  );
  const track = screen.getByRole("radiogroup", { name: "Colors for" }).getBoundingClientRect();
  expect(track.width).toBeLessThan(160);
  expect(track.height).toBeLessThanOrEqual(36);
});
