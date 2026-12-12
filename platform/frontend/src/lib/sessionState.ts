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

/* Client-side state that stands in for server data until its API lands, such
 * as what the branding settings tabs last saved. Each module that keeps such
 * state registers how to put it back, and everything registered is reset
 * after every test (the shared setup in src/test), so no test leaks into the
 * next. This resets what's in memory only. What the branding modules also
 * store in this browser (lib/brandingStorage) is cleared by the browser tests'
 * setup. Signing out doesn't reset either: branding belongs to the org and
 * project, not to whoever signed in. When a module's API lands, its data
 * moves to RTK Query and its registration goes. */

const resets = new Set<() => void>();

/** Registers how to put a module's session state back to its start. Call it once, at module load. */
export function registerSessionReset(reset: () => void): void {
  resets.add(reset);
}

/** Puts every registered module's session state back to its start. */
export function resetSessionState(): void {
  for (const reset of resets) reset();
}
