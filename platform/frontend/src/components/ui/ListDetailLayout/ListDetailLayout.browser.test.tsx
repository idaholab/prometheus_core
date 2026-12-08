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

/* ListDetailLayout in a real browser, with the app's CSS: side by side from
 * 1024px with the list at up to its width and scrolling on its own, stacked
 * below that. ListDetailLayout.dom.test.tsx covers region names and the empty
 * state. */
import { render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { ListDetailLayout } from "./ListDetailLayout.tsx";

const region = (name: string) => screen.getByRole("region", { name });

/** The layout in a fixed-height frame, as the app shell gives it. */
function renderLayout(width: number, items = 3, withToolbar = false) {
  return render(
    <div style={{ display: "flex", width, height: 600 }}>
      <ListDetailLayout
        toolbar={withToolbar ? <input aria-label="Search jobs" /> : undefined}
        listLabel="Jobs"
        detailLabel="Job details"
        listWidth={560}
        list={
          <ul>
            {Array.from({ length: items }, (_, i) => (
              <li key={i} style={{ height: 120 }}>
                Job {i}
              </li>
            ))}
          </ul>
        }
        detail={<p>Details</p>}
      />
    </div>,
  );
}

afterEach(() => page.viewport(414, 896));

// Behavior: from 1024px the list and detail sit side by side, and the list
// stops at its width (560px) so the detail panel gets the rest.
test("side by side from 1024px, the list capped at its width", async () => {
  await page.viewport(1600, 900);
  renderLayout(1600);
  const list = region("Jobs").getBoundingClientRect();
  const detail = region("Job details").getBoundingClientRect();

  expect(detail.left).toBeGreaterThanOrEqual(list.right);
  expect(detail.top).toBe(list.top);
  expect(list.width).toBe(560);
});

// Behavior: where 45% of the space is less than the list's width, the list
// takes 45%, so the detail panel isn't squeezed next to the sidebar.
test("the list narrows to 45% when there's less room", async () => {
  await page.viewport(1100, 900);
  renderLayout(1000);

  expect(region("Jobs").getBoundingClientRect().width).toBeCloseTo(450, 0);
});

// Behavior: a long list scrolls inside its own column, so the detail panel
// stays where it is.
test("a long list scrolls on its own, side by side", async () => {
  await page.viewport(1600, 900);
  renderLayout(1600, 20);
  const scroller = screen.getByTestId("list-scroll");

  expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
  expect(getComputedStyle(scroller).overflowY).toBe("auto");
  expect(region("Jobs").getBoundingClientRect().height).toBeLessThanOrEqual(600);
  expect(region("Job details").getBoundingClientRect().height).toBeLessThanOrEqual(600);
});

// Behavior: scrolling a long list moves only the list; the toolbar (search,
// tabs) stays where it was at the top of the column, in reach.
test("the toolbar stays put while the list scrolls", async () => {
  await page.viewport(1600, 900);
  renderLayout(1600, 20, true);
  const search = screen.getByRole("textbox", { name: "Search jobs" });
  const scroller = screen.getByTestId("list-scroll");
  const searchTop = search.getBoundingClientRect().top;
  const firstTop = screen.getByText("Job 0").getBoundingClientRect().top;

  scroller.scrollTop = 600;
  await new Promise((resolve) => requestAnimationFrame(resolve));

  expect(scroller.scrollTop).toBeGreaterThan(0);
  expect(search.getBoundingClientRect().top).toBe(searchTop);
  expect(screen.getByText("Job 0").getBoundingClientRect().top).toBeLessThan(firstTop);
  // The column itself never scrolls, so the toolbar can't slide away.
  expect(region("Jobs").scrollTop).toBe(0);
  // The list starts under the toolbar, not behind it.
  expect(firstTop).toBeGreaterThanOrEqual(search.getBoundingClientRect().bottom);
});

// Behavior: with a toolbar, the column keeps the same 24px padding at its
// edges, and the list starts 16px under the toolbar.
test("the toolbar and list keep the column's padding", async () => {
  await page.viewport(1600, 900);
  renderLayout(1600, 3, true);
  const column = region("Jobs").getBoundingClientRect();
  const search = screen.getByRole("textbox", { name: "Search jobs" }).getBoundingClientRect();
  const first = screen.getByText("Job 0").getBoundingClientRect();

  expect(search.top - column.top).toBe(24);
  expect(search.left - column.left).toBe(24);
  expect(first.left - column.left).toBe(24);
  expect(first.top - search.bottom).toBe(16);
});

// Behavior: below 1024px nothing is pinned: the toolbar scrolls away with
// the page like everything else, so it doesn't take a phone's screen.
test("stacked below 1024px, the toolbar isn't pinned", async () => {
  await page.viewport(800, 900);
  renderLayout(800, 20, true);
  const scroller = screen.getByTestId("list-scroll");

  expect(getComputedStyle(scroller).overflowY).toBe("visible");
  expect(getComputedStyle(region("Jobs")).overflowY).toBe("visible");
});

// Behavior: below 1024px the detail panel stacks under the list at full width.
test("stacked below 1024px", async () => {
  await page.viewport(800, 900);
  renderLayout(800);
  const list = region("Jobs").getBoundingClientRect();
  const detail = region("Job details").getBoundingClientRect();

  expect(detail.top).toBeGreaterThanOrEqual(list.bottom);
  expect(list.width).toBe(800);
  expect(detail.width).toBe(800);
});
