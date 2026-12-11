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

import { expect, test } from "vitest";
import { initials } from "./initials";

// Behavior: initials are the first letters of up to two words, a short
// single word as it is, and only the part of an email before the @.
test.each([
  ["Research & Development", "RD"],
  ["Elena Voss", "EV"],
  ["elena voss mendez", "EV"],
  ["INL", "INL"],
  ["ops", "OPS"],
  ["Prometheus", "P"],
  ["elena.voss@example.com", "EV"],
  ["thermal_lab-2", "TL"],
  ["  ", "?"],
  ["&", "?"],
])("the initials of %j are %s", (name, expected) => {
  expect(initials(name)).toBe(expected);
});
