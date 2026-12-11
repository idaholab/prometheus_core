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
import { contrastRatio, setTheme, THEMES, token } from "@/test/browserColors";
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

for (const theme of THEMES) {
  // Behavior: a divider's label is small capitals that still meet 4.5:1 on the
  // page, and adding a divider doesn't change the row's height.
  test(`a divider's label is readable and keeps the row height (${theme} theme)`, () => {
    setTheme(theme);
    const plain = render(
      <Tabs
        tabs={[{ id: "members", label: "Members" }]}
        selected="members"
        onChange={() => {}}
        label="Plain"
      />,
    );
    const without = plain.container.getBoundingClientRect().height;
    plain.unmount();

    const { container } = render(
      <div className="bg-base-100">
        <Tabs
          tabs={[
            { id: "members", label: "Members" },
            { id: "keys", label: "Signing keys", divider: "Platform" },
          ]}
          selected="members"
          onChange={() => {}}
          label="Org settings"
        />
      </div>,
    );
    const label = getComputedStyle(screen.getByText("Platform"));

    expect(label.textTransform).toBe("uppercase");
    expect(contrastRatio(label.color, token("base-100"))).toBeGreaterThanOrEqual(4.5);
    expect(label.color).toBe(token("content-muted"));
    const rule = screen.getByText("Platform").previousElementSibling!;
    expect(getComputedStyle(rule).backgroundColor).toBe(token("line-strong"));
    expect(container.getBoundingClientRect().height).toBeCloseTo(without, 0);
  });
}
