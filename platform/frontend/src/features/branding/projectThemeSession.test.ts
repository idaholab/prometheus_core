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

/* A theme this browser stored comes back only if every color in it is
 * "#RRGGBB", the unlocked status colors included (PPLT-643, PPLT-645), since
 * they go into CSS and the contrast math. How the storage works is in
 * lib/brandingStorage.browser.test.tsx. */
import { expect, test } from "vitest";
import { isStoredTheme } from "./projectThemeSession";
import { PLACEHOLDER_PROJECT_THEME } from "./themePlaceholders";
import type { ProjectTheme } from "./themeTypes";

const theme: ProjectTheme = {
  preset: "custom",
  linked: { dark: true, light: false },
  colors: PLACEHOLDER_PROJECT_THEME,
};

// Behavior: a theme with no status colors, or with unlocked ones that are
// each "#RRGGBB", is a theme.
test("a theme with valid status colors, or none, is kept", () => {
  expect(isStoredTheme(theme)).toBe(true);
  expect(isStoredTheme({ ...theme, status: { dark: { warning: "#B45309" }, light: {} } })).toBe(true);
});

// Behavior: a status color that isn't "#RRGGBB", isn't a string, or is for a
// tone or set the app doesn't have turns the whole theme away.
test("a theme with a bad status color is turned away", () => {
  for (const status of [
    { dark: { warning: "red;}" } },
    { dark: { warning: 12 } },
    { dark: { purple: "#B45309" } },
    { dusk: { warning: "#B45309" } },
    { dark: null },
    "warning",
    null,
  ]) {
    expect(isStoredTheme({ ...theme, status }), JSON.stringify(status)).toBe(false);
  }
});
