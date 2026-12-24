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

/* navLabel: the page title for each nav id. */
import { expect, test } from "vitest";
import { navLabel, type NavId } from "./nav";

// Behavior: each page's title comes from its nav label, including the pinned
// Project settings, and an id outside the nav gives no title.
test.each([
  ["home", "Home"],
  ["project-settings", "Project settings"],
  ["jobs-console", "Jobs Console"],
  ["artifacts", "Artifacts"],
] as const)("the title for %s is %s", (id, label) => {
  expect(navLabel(id)).toBe(label);
});

test("an id outside the nav gives an empty title", () => {
  expect(navLabel("not-a-page" as NavId)).toBe("");
});
