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
import { formatUpdateDate, UPDATES } from "./updates";

test("dates read the American way, and an unmerged entry reads In review", () => {
  expect(formatUpdateDate("2026-12-08")).toBe("Dec 8, 2026");
  expect(formatUpdateDate("2026-01-31")).toBe("Jan 31, 2026");
  expect(formatUpdateDate(null)).toBe("In review");
});

test("updates are newest first, with unmerged ones at the top", () => {
  const dated = UPDATES.map((u) => u.date ?? "9999-99-99");
  expect(dated).toEqual([...dated].sort().reverse());
});

test("every update names a ticket and says what to do", () => {
  for (const u of UPDATES) {
    expect(u.ticket).toMatch(/^PPLT-\d+$/);
    expect(u.action.length).toBeGreaterThan(0);
    if (u.date !== null) expect(u.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }
});
