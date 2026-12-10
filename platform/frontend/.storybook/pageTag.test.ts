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
import { showsPanel } from "./pageTag";

test("a reading page never shows the addons panel; a component story keeps the user's choice", () => {
  expect(showsPanel(["dev", "page"], true)).toBe(false);
  expect(showsPanel(["dev", "test"], true)).toBe(true);
  expect(showsPanel(["dev", "test"], false)).toBe(false);
  // Before the index loads there are no tags yet
  expect(showsPanel(undefined, true)).toBe(true);
});
