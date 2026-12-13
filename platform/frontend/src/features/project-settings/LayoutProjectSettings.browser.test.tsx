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

/* Project settings in a real browser, with the app's CSS: the tab panel's
 * focus ring. PageProjectSettings.dom.test.tsx covers the tabs and the URL. */
import { render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test } from "vitest";
// The real keyboard and pointer (Playwright), so CSS :focus-visible applies.
import { userEvent } from "vitest/browser";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { LayoutProjectSettings } from "./LayoutProjectSettings.tsx";

/** The layout in a data router, since the Branding tab guards leaving with unsaved changes. */
function renderLayout() {
  const router = createMemoryRouter([
    { path: "/", element: <LayoutProjectSettings tab="branding" onTabChange={() => {}} /> },
  ]);
  return render(<RouterProvider router={router} />);
}

for (const theme of THEMES) {
  // Behavior: tabbing from the tab row into the panel draws the primary-mark
  // ring around it, so keyboard users see where focus went.
  test(`keyboard focus on the tab panel draws the primary-mark ring (${theme} theme)`, async () => {
    setTheme(theme);
    renderLayout();

    await userEvent.keyboard("{Tab}{Tab}");
    const panel = screen.getByRole("tabpanel");
    expect(document.activeElement).toBe(panel);
    const s = getComputedStyle(panel);

    expect(s.outlineStyle).toBe("solid");
    expect(Number.parseFloat(s.outlineWidth)).toBe(2);
    expect(s.outlineColor).toBe(token("primary-mark"));
  });
}

// Behavior: clicking the panel focuses it without a ring. The click is in
// the panel's corner, its padding, so it lands on the panel rather than on
// whichever field happens to sit in the middle.
test("mouse focus on the tab panel draws no ring", async () => {
  renderLayout();

  const panel = screen.getByRole("tabpanel");
  await userEvent.click(panel, { position: { x: 2, y: 2 } });
  expect(document.activeElement).toBe(panel);

  expect(getComputedStyle(panel).outlineStyle).toBe("none");
});
