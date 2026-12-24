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

/* EmptyState in a real browser, with the app's CSS: the panel size every list
 * uses stays as it was, and the page size matches Figma J.5.
 * EmptyState.dom.test.tsx covers what shows. */
import { render, screen } from "@testing-library/react";
import { Inbox } from "lucide-react";
import { expect, test } from "vitest";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { EmptyState } from "./EmptyState.tsx";

const px = (value: string) => Number.parseFloat(value);
const iconBox = () => getComputedStyle(screen.getByTestId("icon").parentElement!);

for (const theme of THEMES) {
  // Behavior: the panel size (the default) keeps its boxed icon on base-200
  // with a faint icon and a 14px semibold title, as every list has had.
  test(`the panel size keeps its boxed icon (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <EmptyState
        icon={<Inbox data-testid="icon" />}
        title="No approvals waiting"
        hint="New ones appear here."
      />,
    );

    expect(iconBox().backgroundColor).toBe(token("base-200"));
    expect(px(iconBox().borderTopLeftRadius)).toBe(16);
    expect(px(getComputedStyle(screen.getByText("No approvals waiting")).fontSize)).toBe(14);
    expect(Number(getComputedStyle(screen.getByText("No approvals waiting")).fontWeight)).toBe(600);
  });

  // Behavior: the page size has a round primary-tinted icon in the accent indigo, an
  // 18px semibold title (the Heading/H2 text style) and a 13px hint in secondary text (Figma J.5).
  test(`the page size has a round tinted icon and a larger title (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <EmptyState
        icon={<Inbox data-testid="icon" />}
        title="No jobs yet"
        hint="Jobs show up here."
        size="page"
      />,
    );
    const title = getComputedStyle(screen.getByText("No jobs yet"));

    expect(iconBox().backgroundColor).toBe(token("tint-primary"));
    expect(iconBox().color).toBe(token("accent"));
    expect(px(iconBox().borderTopLeftRadius)).toBeGreaterThanOrEqual(px(iconBox().height) / 2);
    expect(px(title.fontSize)).toBe(18);
    expect(Number(title.fontWeight)).toBe(600);
    expect(px(getComputedStyle(screen.getByText("Jobs show up here.")).fontSize)).toBe(13);
    expect(getComputedStyle(screen.getByText("Jobs show up here.")).color).toBe(token("content-muted"));
  });
}

// Behavior: on a page, a long hint wraps at 440px (Figma J.5) rather than
// running across the whole page, and the actions sit 8px apart under it.
test("the page hint wraps at 440px and the actions sit 8px apart", () => {
  const long =
    "Jobs show up here when a workflow runs: started from chat, or from a workflow template. ".repeat(3);
  render(
    <div style={{ width: 1200 }}>
      <EmptyState
        icon={<Inbox />}
        title="No jobs yet"
        hint={long}
        size="page"
        actions={
          <>
            <button type="button">First</button>
            <button type="button">Second</button>
          </>
        }
      />
    </div>,
  );

  expect(screen.getByText(long.trim()).getBoundingClientRect().width).toBeLessThanOrEqual(440);
  const first = screen.getByRole("button", { name: "First" }).getBoundingClientRect();
  const second = screen.getByRole("button", { name: "Second" }).getBoundingClientRect();
  expect(second.left - first.right).toBeCloseTo(8, 0);
});
