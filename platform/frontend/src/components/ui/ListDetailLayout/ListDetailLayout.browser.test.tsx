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
function renderLayout(width: number, items = 3) {
  return render(
    <div style={{ display: "flex", width, height: 600 }}>
      <ListDetailLayout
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
  const list = region("Jobs");

  expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
  expect(getComputedStyle(list).overflowY).toBe("auto");
  expect(region("Job details").getBoundingClientRect().height).toBeLessThanOrEqual(600);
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
