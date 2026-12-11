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

/* The app's first render waits for saved branding (PPLT-643), but only so
 * long: a stalled IndexedDB must never leave the page blank. What's restored,
 * and from where, is in lib/brandingStorage.browser.test.tsx. */
import { afterEach, expect, test, vi } from "vitest";

const calls: string[] = [];
let load: () => Promise<Record<string, unknown>> = async () => ({});

vi.mock("@/lib/brandingStorage", () => ({ loadStoredBranding: () => load() }));
vi.mock("@/features/shell", () => ({ restoreBranding: () => calls.push("shell") }));
vi.mock("@/features/branding", () => ({ restoreProjectTheme: () => calls.push("projectTheme") }));
vi.mock("@/features/admin", () => ({ restoreOrgBranding: () => calls.push("org") }));

const { restoreSavedBranding, RESTORE_TIMEOUT_MS } = await import("./restoreBranding.ts");

afterEach(() => {
  calls.length = 0;
  vi.useRealTimers();
});

// Behavior: a load that comes back in time restores every part of the app.
test("a load in time restores every entry", async () => {
  load = async () => ({ shell: {} });
  await restoreSavedBranding();
  expect(calls).toEqual(["shell", "projectTheme", "org"]);
});

// Behavior: a load that stalls lets the app start once the wait runs out,
// with the placeholder content, and a late answer changes nothing.
test("a stalled load gives up after the wait, and a late answer is ignored", async () => {
  vi.useFakeTimers();
  let answer!: (value: Record<string, unknown>) => void;
  load = () => new Promise((resolve) => (answer = resolve));

  const started = restoreSavedBranding();
  await vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT_MS);
  await started;
  expect(calls).toEqual([]);

  answer({ shell: {} });
  await vi.advanceTimersByTimeAsync(0);
  expect(calls).toEqual([]);
});
