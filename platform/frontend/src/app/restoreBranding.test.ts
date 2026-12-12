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
let shellRestore = () => {
  calls.push("shell");
};
vi.mock("@/features/shell", () => ({ restoreBranding: () => shellRestore() }));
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

// Behavior: a part that can't use its entry keeps its placeholder content,
// and the rest still restore, so the first render always happens.
test("one restore that throws doesn't stop the others", async () => {
  const before = shellRestore;
  shellRestore = () => {
    throw new TypeError("not an entry");
  };
  load = async () => ({ shell: {} });
  await expect(restoreSavedBranding()).resolves.toBeUndefined();
  expect(calls).toEqual(["projectTheme", "org"]);
  shellRestore = before;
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
