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

/* The theme check keeps the answers of its pure steps (PPLT-645) so a
 * suggestion's search stays quick. What it keeps, and that it starts over at
 * its limit, is checked here. */
import { expect, test, vi } from "vitest";
import { remembered } from "./remembered";

// Behavior: a key asked again gives the kept answer without working it out.
test("an answer is worked out once per key", () => {
  const compute = vi.fn((key: string) => key.length);
  const length = remembered(compute, 10);

  expect(length("#808080")).toBe(7);
  expect(length("#808080")).toBe(7);
  expect(length("#FFF")).toBe(4);
  expect(compute).toHaveBeenCalledTimes(2);
});

// Behavior: a falsy answer is kept too, so 0 isn't worked out again.
test("a zero answer is kept", () => {
  const compute = vi.fn(() => 0);
  const zero = remembered(compute, 10);

  zero("#000000");
  zero("#000000");
  expect(compute).toHaveBeenCalledTimes(1);
});

// Behavior: past its limit it starts over, so the oldest answers are worked out again.
test("the store starts over at its limit", () => {
  const compute = vi.fn((key: string) => key);
  const echo = remembered(compute, 2);

  echo("a");
  echo("b");
  echo("c");
  expect(compute).toHaveBeenCalledTimes(3);
  echo("a");
  expect(compute).toHaveBeenCalledTimes(4);
  echo("c");
  expect(compute).toHaveBeenCalledTimes(4);
});
