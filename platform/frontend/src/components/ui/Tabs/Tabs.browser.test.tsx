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

/* Tabs in a real browser, with the app's CSS: the count badge's colors and
 * shape (Figma J.1). Tabs.dom.test.tsx covers names, selection and keys. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
// The real keyboard (Playwright), so CSS :focus-visible applies.
import { userEvent } from "vitest/browser";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { Tabs } from "./Tabs.tsx";

const TABS = [
  { id: "all", label: "All", count: 17 },
  { id: "failed", label: "Failed", count: 1 },
];

const badge = (count: string) => getComputedStyle(screen.getByText(count));

for (const theme of THEMES) {
  // Behavior: the selected tab's count sits on a primary tint, the others on
  // the darkest base color with dimmed text, so the count follows the
  // selection. The selected count's text stays the ordinary text color.
  test(`the selected tab's count is tinted primary (${theme} theme)`, () => {
    setTheme(theme);
    render(<Tabs tabs={TABS} selected="all" onChange={() => {}} label="Job status" />);

    expect(badge("17").backgroundColor).toBe(token("tint-primary-strong"));
    expect(badge("17").color).toBe(token("base-content"));
    expect(badge("1").backgroundColor).toBe(token("base-300"));
    expect(badge("1").color).toBe(token("content-muted"));
  });
}

// Behavior: the count is a small monospace pill, 16px tall, so the tab row's
// height doesn't change when counts are added.
test("the count is a 16px monospace pill that keeps the row height", () => {
  const { rerender } = render(
    <Tabs tabs={[{ id: "all", label: "All" }]} selected="all" onChange={() => {}} label="Job status" />,
  );
  const without = screen.getByRole("tab", { name: "All" }).getBoundingClientRect().height;

  rerender(<Tabs tabs={TABS} selected="all" onChange={() => {}} label="Job status" />);
  const pill = screen.getByText("17");
  const style = getComputedStyle(pill);

  expect(pill.getBoundingClientRect().height).toBeCloseTo(16, 0);
  expect(Number.parseFloat(style.borderTopLeftRadius)).toBeGreaterThanOrEqual(8);
  expect(style.fontFamily).toMatch(/mono/i);
  expect(screen.getByRole("tab", { name: "All 17" }).getBoundingClientRect().height).toBeLessThanOrEqual(
    without + 2,
  );
});

const px = (value: string) => Number.parseFloat(value);

for (const variant of ["underline", "pill"] as const) {
  for (const theme of THEMES) {
    // Behavior: a tab reached with the keyboard shows the shared 2px
    // primary-mark focus ring with rounded corners, set off the label, not the
    // browser's default box tight on the text.
    test(`keyboard focus shows the shared ring on a ${variant} tab (${theme} theme)`, async () => {
      setTheme(theme);
      render(<Tabs tabs={TABS} selected="all" onChange={() => {}} label="Job status" variant={variant} />);

      await userEvent.keyboard("{Tab}");
      const tab = screen.getByRole("tab", { name: "All 17" });
      expect(document.activeElement).toBe(tab);
      const s = getComputedStyle(tab);

      expect(s.outlineStyle).toBe("solid");
      expect(px(s.outlineWidth)).toBe(2);
      expect(s.outlineColor).toBe(token("primary-mark"));
      expect(px(s.outlineOffset)).toBeGreaterThanOrEqual(2);
      expect(px(s.borderTopLeftRadius)).toBeGreaterThan(0);
    });
  }
}

// Behavior: the room made for the focus ring doesn't move the tabs. The first
// tab still starts at the row's left edge and sits on the rule, as before the
// ring was added.
test("the focus ring's room doesn't shift the tabs", () => {
  const { container } = render(<Tabs tabs={TABS} selected="all" onChange={() => {}} label="Job status" />);
  const row = (container.firstElementChild as HTMLElement).getBoundingClientRect();
  const first = screen.getByRole("tab", { name: "All 17" }).getBoundingClientRect();

  expect(first.top).toBeCloseTo(row.top, 0);
  expect(first.left).toBeCloseTo(row.left, 0);
  expect(first.bottom).toBeCloseTo(row.bottom, 0);
});
