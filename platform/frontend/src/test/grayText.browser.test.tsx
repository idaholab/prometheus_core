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

/* The gray text levels in a real browser, with the app's CSS: each reads
 * (WCAG 2.1 AA, 4.5:1) on every surface text sits on, in both themes. */
import { expect, test } from "vitest";
import { contrastRatio, cssColor, setTheme, THEMES, token } from "./browserColors";

const SURFACES = {
  "base-100": () => token("base-100"),
  "base-200": () => token("base-200"),
  "base-300": () => token("base-300"),
  // The menu-panel surface (menus, popovers), mixed as index.css does
  menu: () => cssColor("color-mix(in oklab, var(--color-base-content) 5%, var(--color-base-100))"),
};

for (const theme of THEMES) {
  // Behavior: content-muted and content-subtle pass 4.5:1 on every surface.
  test(`gray text levels pass contrast on every surface (${theme} theme)`, () => {
    setTheme(theme);
    for (const level of ["base-content", "content-muted", "content-subtle"]) {
      for (const [surface, color] of Object.entries(SURFACES)) {
        expect(contrastRatio(token(level), color()), `${level} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
}

// Behavior: 60% is the floor. At 50%, the level most gray text used before,
// text fails on the menu in dark and on every surface in light.
test("base-content at 50% fails, so it isn't a text level", () => {
  setTheme("light");
  expect(contrastRatio(token("base-content", 50), token("base-300"))).toBeLessThan(4.5);
  setTheme("dark");
  expect(
    contrastRatio(
      token("base-content", 50),
      cssColor("color-mix(in oklab, var(--color-base-content) 5%, var(--color-base-100))"),
    ),
  ).toBeLessThan(4.5);
});
