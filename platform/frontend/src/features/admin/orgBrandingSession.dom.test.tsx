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

/* Org branding's saved preset and Custom… colors come back from what this
 * browser stored (PPLT-643), and anything that doesn't fit is ignored. How
 * the storage itself works is in lib/brandingStorage.browser.test.tsx. */
import { expect, test } from "vitest";
import { restoreOrgBranding, savedOrgBranding, savedOrgCustomTheme } from "./orgBrandingSession";

const orgBranding = { orgName: "Demo Lab", orgLogoUrl: null };

// Behavior: a stored preset and Custom… colors are what the tab starts from.
test("the stored preset and Custom… colors are restored", () => {
  const customTheme = { ...savedOrgCustomTheme(), preset: "custom", linked: { dark: false, light: true } };
  restoreOrgBranding({ values: { preset: "lab-green", customTheme }, logos: {} });

  expect(savedOrgBranding(orgBranding).preset).toBe("lab-green");
  expect(savedOrgCustomTheme().linked).toEqual({ dark: false, light: true });
});

// Behavior: a preset the app no longer has, or colors with the wrong shape,
// leave the placeholder in place.
test("an unknown preset or misshapen colors are ignored", () => {
  const before = savedOrgCustomTheme();
  restoreOrgBranding({ values: { preset: "neon", customTheme: { preset: 1 } }, logos: {} });
  restoreOrgBranding(undefined);
  expect(savedOrgBranding(orgBranding).preset).toBe("prometheus");
  // The right shape, but a color that isn't "#RRGGBB"
  const notHex = {
    ...before,
    colors: { ...before.colors, dark: { ...before.colors.dark, primary: "red;}" } },
  };
  restoreOrgBranding({ values: { preset: "lab-green", customTheme: notHex }, logos: {} });

  expect(savedOrgCustomTheme()).toBe(before);
});
