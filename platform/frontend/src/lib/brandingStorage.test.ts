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

/* brandingStorage's pure helpers, in Node. What it does with IndexedDB is in
 * brandingStorage.browser.test.tsx. */
import { expect, test } from "vitest";
import { matchesShape } from "./brandingStorage";

// Behavior: a stored value is used only if it has the template's keys, with
// the same kinds of values, at every level. Extra keys are fine.
test("matchesShape checks keys and value types all the way down", () => {
  const template = { name: "", theme: { linked: { dark: true } } };
  expect(matchesShape({ name: "a", theme: { linked: { dark: false } }, extra: 1 }, template)).toBe(true);
  expect(matchesShape({ name: "a", theme: { linked: { dark: "no" } } }, template)).toBe(false);
  expect(matchesShape({ name: "a" }, template)).toBe(false);
  expect(matchesShape(null, template)).toBe(false);
  expect(matchesShape([], template)).toBe(false);
});
