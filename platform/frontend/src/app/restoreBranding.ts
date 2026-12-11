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

/**
 * Puts back the branding this browser last saved (lib/brandingStorage), before
 * the app first renders, so the sidebar, the browser tab and both Branding
 * tabs start from it rather than the placeholder content. Each part of the app
 * that saves branding restores its own entry. When the branding API lands
 * (PPLT-628), the server's copy replaces these once it arrives.
 */
import { restoreOrgBranding } from "@/features/admin";
import { restoreProjectTheme } from "@/features/branding";
import { restoreBranding } from "@/features/shell";
import { loadStoredBranding } from "@/lib/brandingStorage";

export async function restoreSavedBranding(): Promise<void> {
  const stored = await loadStoredBranding();
  restoreBranding(stored.shell);
  restoreProjectTheme(stored.projectTheme);
  restoreOrgBranding(stored.org);
}
