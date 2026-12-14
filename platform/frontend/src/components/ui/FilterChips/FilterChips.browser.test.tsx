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

/* FilterChips in a real browser, with the app's CSS: the selected chip stands
 * out from the rest, and a long row wraps instead of running off the side.
 * FilterChips.dom.test.tsx covers names, pressed state and clicks. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { layered, setTheme, THEMES, token } from "@/test/browserColors";
import { FilterChips } from "./FilterChips.tsx";

const CHIPS = [
  { id: "all", label: "All" },
  { id: "running", label: "Running" },
  { id: "failed", label: "Failed" },
];

for (const theme of THEMES) {
  // Behavior: the selected chip has a primary-mark border (3:1 in both themes), a primary tint and bold
  // text; the others have a line-strong border, no fill and normal weight. Its text
  // stays the ordinary text color, so it reads in both themes.
  test(`the selected chip stands out (${theme} theme)`, () => {
    setTheme(theme);
    render(<FilterChips label="Status" chips={CHIPS} selected="running" />);
    const selected = getComputedStyle(screen.getByRole("button", { name: "Running" }));
    const other = getComputedStyle(screen.getByRole("button", { name: "All" }));

    expect(selected.borderColor).toBe(token("primary-mark"));
    expect(selected.backgroundColor).toBe(token("tint-primary-strong"));
    expect(selected.color).toBe(token("base-content"));
    expect(Number(selected.fontWeight)).toBe(700);

    // The strong line, as SegmentedChoice's unselected chips and other control
    // outlines use, so the chip's edge still shows on a base-300 surface
    expect(other.borderColor).toBe(token("line-strong"));
    expect(layered(token("base-300"), other.borderColor)).not.toBe(layered(token("base-300")));
    expect(other.borderColor).not.toBe(selected.borderColor);
    expect(other.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(Number(other.fontWeight)).toBeLessThan(700);
  });
}

// Behavior: chips are pill-shaped.
test("chips are pills", () => {
  render(<FilterChips label="Status" chips={CHIPS} selected="all" />);
  const chip = screen.getByRole("button", { name: "All" });
  const { height } = chip.getBoundingClientRect();
  expect(Number.parseFloat(getComputedStyle(chip).borderTopLeftRadius)).toBeGreaterThanOrEqual(height / 2);
});

// Behavior: when the chips don't fit on one line, the row wraps onto more
// lines within its container rather than overflowing it.
test("a row too long for its container wraps", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ id: String(i), label: `Filter ${i}` }));
  render(
    <div style={{ width: 240 }}>
      <FilterChips label="Many" chips={many} selected="0" />
    </div>,
  );
  const group = screen.getByRole("group", { name: "Many" });
  expect(group.scrollWidth).toBeLessThanOrEqual(240);
  const tops = new Set(
    screen.getAllByRole("button").map((chip) => Math.round(chip.getBoundingClientRect().top)),
  );
  expect(tops.size).toBeGreaterThan(1);
});
