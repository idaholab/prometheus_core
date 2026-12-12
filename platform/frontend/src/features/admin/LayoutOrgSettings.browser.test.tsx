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

/* Org settings in a real browser, with the app's CSS: the "Not built yet"
 * panel's focus ring. LayoutOrgSettings.dom.test.tsx covers the tabs. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
// The real keyboard and pointer (Playwright), so CSS :focus-visible applies.
import { userEvent } from "vitest/browser";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { LayoutOrgSettings } from "./LayoutOrgSettings.tsx";

for (const theme of THEMES) {
  // Behavior: tabbing from the tab row into a "Not built yet" panel draws the
  // primary-mark ring around it, so keyboard users see where focus went.
  test(`keyboard focus on the tab panel draws the primary-mark ring (${theme} theme)`, async () => {
    setTheme(theme);
    render(<LayoutOrgSettings tab="agents" showPlatform={false} onTabChange={() => {}} />);

    await userEvent.keyboard("{Tab}{Tab}");
    const panel = screen.getByRole("tabpanel");
    expect(document.activeElement).toBe(panel);
    const s = getComputedStyle(panel);

    expect(s.outlineStyle).toBe("solid");
    expect(Number.parseFloat(s.outlineWidth)).toBe(2);
    expect(s.outlineColor).toBe(token("primary-mark"));
  });
}

// Behavior: clicking the panel focuses it without a ring.
test("mouse focus on the tab panel draws no ring", async () => {
  render(<LayoutOrgSettings tab="agents" showPlatform={false} onTabChange={() => {}} />);

  const panel = screen.getByRole("tabpanel");
  await userEvent.click(panel);
  expect(document.activeElement).toBe(panel);

  expect(getComputedStyle(panel).outlineStyle).toBe("none");
});
