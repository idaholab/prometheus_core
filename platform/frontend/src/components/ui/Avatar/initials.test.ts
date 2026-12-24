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
  ["LAB", "LAB"],
  ["ops", "OPS"],
  ["Prometheus", "P"],
  ["elena.voss@example.com", "EV"],
  ["thermal_lab-2", "TL"],
  ["  ", "?"],
  ["&", "?"],
  ["\u0301", "?"],
])("the initials of %j are %s", (name, expected) => {
  expect(initials(name)).toBe(expected);
});

// Behavior: a letter outside the Basic Multilingual Plane stays one whole
// letter, not half of one, and a vowel written as a combining mark stays.
test.each([
  ["\u{20000}\u{20001} Lab", "\u{20000}L"],
  ["\u0930\u093E\u092E", "\u0930\u093E\u092E"],
  ["E\u0301TS", "E\u0301TS"],
])("the initials of %j keep whole letters and their marks", (name, expected) => {
  expect(initials(name)).toBe(expected);
});
