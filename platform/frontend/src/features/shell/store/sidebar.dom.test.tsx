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

/* The docked sidebar's saved choice: what a saved value reads as, and that a
 * choice is saved and kept for the page when storage is blocked. */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { readSidebarOpen, SIDEBAR_STORAGE_KEY, useSidebarOpen } from "./sidebar";

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

test.each([
  ["nothing saved", null, true],
  ['"true"', "true", true],
  ['"false"', "false", false],
  // Only an explicit "false" collapses, so a stray value never hides the nav
  ['an unexpected value ("0")', "0", true],
])("with %s it reads as expanded=%s", (_, saved, expected) => {
  if (saved !== null) localStorage.setItem(SIDEBAR_STORAGE_KEY, saved);
  expect(readSidebarOpen()).toBe(expected);
});

test("the hook starts from the saved choice and saves each new one", () => {
  localStorage.setItem(SIDEBAR_STORAGE_KEY, "false");
  const { result } = renderHook(() => useSidebarOpen());
  expect(result.current[0]).toBe(false);

  act(() => result.current[1](true));
  expect(result.current[0]).toBe(true);
  expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("true");
});

test("with storage blocked it starts expanded, and a choice still applies for the page", () => {
  const blocked = () => {
    throw new DOMException("blocked", "SecurityError");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);

  const { result } = renderHook(() => useSidebarOpen());
  expect(result.current[0]).toBe(true);
  act(() => result.current[1](false));
  expect(result.current[0]).toBe(false);
});
