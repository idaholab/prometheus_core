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

/* What Org branding stores in a real browser's IndexedDB (PPLT-643). The
 * storage itself is in lib/brandingStorage.browser.test.tsx. */
import { expect, test } from "vitest";
import { loadStoredBranding, storeBranding } from "@/lib/brandingStorage";
import {
  saveOrgBranding,
  saveOrgCustomTheme,
  savedOrgBranding,
  savedOrgCustomTheme,
} from "./orgBrandingSession";

// Behavior: a save made before the stored branding loaded changes only
// what was saved: saving its Custom… colors keeps the stored
// preset, and saving the preset keeps the stored colors.
test("an org save before the stored branding loaded keeps the rest of it", async () => {
  const customTheme = { ...savedOrgCustomTheme(), linked: { dark: false, light: false } };
  await storeBranding("org", { values: { preset: "lab-green", customTheme }, logos: {} });

  saveOrgCustomTheme({ ...customTheme, preset: "custom" });
  await storeBranding("flush", { values: {}, logos: {} });
  expect((await loadStoredBranding()).org?.values.preset).toBe("lab-green");

  saveOrgBranding({ name: "Lab", preset: "graphite" });
  await storeBranding("flush", { values: {}, logos: {} });
  expect((await loadStoredBranding()).org?.values).toEqual({
    preset: "graphite",
    customTheme: { ...customTheme, preset: "custom" },
  });
});

// Behavior: the org tab's Save passes the preset every time. After a slow
// load left the placeholder preset showing, a name-only Save keeps the
// stored preset.
test("a name-only org Save after a slow load keeps the stored preset", async () => {
  const customTheme = savedOrgCustomTheme();
  await storeBranding("org", { values: { preset: "lab-green", customTheme }, logos: {} });

  // What the org tab's Save passes: the name, and the placeholder preset shown
  saveOrgBranding({ name: "New Lab", preset: savedOrgBranding({ orgName: "x", orgLogoUrl: null }).preset });
  await storeBranding("flush", { values: {}, logos: {} });
  expect((await loadStoredBranding()).org?.values.preset).toBe("lab-green");
});
