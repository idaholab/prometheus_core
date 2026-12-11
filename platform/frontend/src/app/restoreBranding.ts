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
 * that saves branding restores its own entry. It waits at most
 * RESTORE_TIMEOUT_MS. When the branding API lands
 * (PPLT-628), the server's copy replaces these once it arrives.
 */
import { restoreOrgBranding } from "@/features/admin";
import { restoreProjectTheme } from "@/features/branding";
import { restoreBranding } from "@/features/shell";
import { loadStoredBranding } from "@/lib/brandingStorage";

/**
 * How long the first render waits for IndexedDB. Opening it can stall (another
 * tab holding it open during an upgrade), and the app mustn't sit on a blank
 * page, so past this it starts with the placeholder content instead.
 */
export const RESTORE_TIMEOUT_MS = 1000;

export async function restoreSavedBranding(timeoutMs = RESTORE_TIMEOUT_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  // A load that arrives after the wait is dropped, so the brand doesn't
  // change under someone who has already started using the app
  const stored = await Promise.race([loadStoredBranding(), timedOut]);
  clearTimeout(timer);
  if (!stored) return;
  // One part that can't use its entry keeps its placeholder content, and the
  // rest still restore: nothing here may stop the first render
  const restores = [
    () => restoreBranding(stored.shell),
    () => restoreProjectTheme(stored.projectTheme),
    () => restoreOrgBranding(stored.org),
  ];
  for (const restore of restores) {
    try {
      restore();
    } catch {
      // The placeholder content stays
    }
  }
}
