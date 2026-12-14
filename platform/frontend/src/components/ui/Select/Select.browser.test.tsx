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

/* Select in a real browser, with the app's CSS: DaisyUI's select draws it the
 * same as SearchInput beside it, with its chevron, in both themes.
 * Select.dom.test.tsx covers the name and picking. */
import { render, screen } from "@testing-library/react";
import { Calendar } from "lucide-react";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { SearchInput } from "@/components/ui/SearchInput";
import { setTheme, THEMES } from "@/test/browserColors";
import { Select } from "./Select.tsx";

const OPTIONS = [
  { value: "week", label: "Last 7 days" },
  { value: "all", label: "All time" },
];

/** The DaisyUI wrapper the select sits in: what draws its border and fill. */
const box = () => screen.getByRole("combobox").closest("label")!;

for (const theme of THEMES) {
  // Behavior: beside the search box (as in Figma J.1), the select has the same
  // height, border, fill and corners, so the two read as one toolbar.
  test(`matches SearchInput beside it (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <div style={{ display: "flex", gap: 8 }}>
        <SearchInput label="Search" placeholder="Search" />
        <Select
          label="Date range"
          options={OPTIONS}
          value="week"
          onChange={() => {}}
          icon={<Calendar size={14} />}
        />
      </div>,
    );
    const search = getComputedStyle(screen.getByRole("searchbox").closest("label")!);
    const select = getComputedStyle(box());

    expect(box().getBoundingClientRect().height).toBe(
      screen.getByRole("searchbox").closest("label")!.getBoundingClientRect().height,
    );
    expect(select.borderTopColor).toBe(search.borderTopColor);
    expect(select.backgroundColor).toBe(search.backgroundColor);
    expect(select.borderTopLeftRadius).toBe(search.borderTopLeftRadius);
  });
}

// Behavior: DaisyUI draws the chevron at the right, and the icon sits at the
// left, both inside the box, with the chosen option's text clear of the icon.
test("shows the icon, the chosen option and a chevron", () => {
  render(
    <Select
      label="Date range"
      options={OPTIONS}
      value="week"
      onChange={() => {}}
      icon={<Calendar data-testid="icon" size={14} />}
    />,
  );
  const outer = box().getBoundingClientRect();
  const icon = screen.getByTestId("icon").getBoundingClientRect();
  const select = screen.getByRole("combobox");

  expect(getComputedStyle(box()).backgroundImage).toContain("linear-gradient");
  expect(icon.left).toBeGreaterThanOrEqual(outer.left);
  expect(icon.right).toBeLessThanOrEqual(outer.right);
  expect(select.getBoundingClientRect().right).toBeLessThanOrEqual(outer.right);
  // The select, and so its text, starts after the icon instead of under it.
  expect(select.getBoundingClientRect().left).toBeGreaterThanOrEqual(icon.right);
});

for (const theme of THEMES) {
  // Behavior: nothing paints over the icon: a point on its right half is the
  // icon itself, not the select drawn on top of it (in both themes, since the
  // select's fill differs).
  test(`the icon isn't covered by the select (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <Select
        label="Date range"
        options={OPTIONS}
        value="week"
        onChange={() => {}}
        icon={<Calendar data-testid="icon" size={14} />}
      />,
    );
    const icon = screen.getByTestId("icon");
    const { left, top, width, height } = icon.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width * 0.75, top + height / 2);

    expect(icon.contains(hit)).toBe(true);
  });
}

// Behavior: Tab reaches the select. What its keys do once focused is the
// browser's own native select behavior (it differs by platform), so it isn't
// pinned here.
test("Tab reaches the select", async () => {
  render(<Select label="Date range" options={OPTIONS} value="week" onChange={() => {}} />);

  await userEvent.keyboard("{Tab}");
  expect(screen.getByRole("combobox", { name: "Date range" })).toHaveFocus();
});
