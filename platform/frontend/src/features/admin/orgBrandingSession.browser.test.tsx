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
import { afterEach, expect, test } from "vitest";
import {
  closeBrandingStorage,
  loadStoredBranding,
  replaceStoredBranding,
  storeBranding,
} from "@/lib/brandingStorage";
import { saveOrgBranding, saveOrgCustomTheme, savedOrgCustomTheme } from "./orgBrandingSession";

afterEach(async () => {
  await closeBrandingStorage();
  await replaceStoredBranding({});
});

// Behavior: the same for the org: saving its Custom… colors keeps the stored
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
