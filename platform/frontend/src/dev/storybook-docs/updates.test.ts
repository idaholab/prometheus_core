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
import { datedUpdates, formatUpdateDate, prUrl, updateKey, UPDATES, type UpdateNote } from "./updates";

test("dates read the American way, and an unmerged entry reads In review", () => {
  expect(formatUpdateDate("2026-12-08")).toBe("Dec 8, 2026");
  expect(formatUpdateDate("2026-01-31")).toBe("Jan 31, 2026");
  expect(formatUpdateDate(null)).toBe("In review");
});

const note = (ticket: string, title: string): UpdateNote => ({
  ticket,
  title,
  summary: "It changed.",
  action: "Nothing.",
});

test("a PR links to its page on GitHub", () => {
  expect(prUrl(598)).toBe("https://github.com/idaholab/prometheus_core/pull/598");
});

test("an entry is found by its ticket and title", () => {
  expect(updateKey(note("PPLT-592", "Avatar"))).toBe("PPLT-592 Avatar");
});

test("entries are newest first by merge day, in review on top, same-day ones in file order", () => {
  const notes = [
    note("PPLT-1", "Old"),
    note("PPLT-2", "In review"),
    note("PPLT-3", "Newer"),
    note("PPLT-4", "Same day as Newer"),
    note("PPLT-5", "Also in review"),
  ];
  const merges = {
    "PPLT-1 Old": { day: "2026-12-10", pr: 587 },
    "PPLT-3 Newer": { day: "2026-12-14", pr: 598 },
    "PPLT-4 Same day as Newer": { day: "2026-12-14", pr: null },
  };
  expect(datedUpdates(notes, merges).map((u) => [u.ticket, u.date, u.pr])).toEqual([
    ["PPLT-2", null, null],
    ["PPLT-5", null, null],
    ["PPLT-3", "2026-12-14", 598],
    ["PPLT-4", "2026-12-14", null],
    ["PPLT-1", "2026-12-10", 587],
  ]);
});

test("with no history every entry is in review, in file order", () => {
  const dated = datedUpdates(UPDATES, {});
  expect(dated.every((u) => u.date === null && u.pr === null)).toBe(true);
  expect(dated.map(updateKey)).toEqual(UPDATES.map(updateKey));
});

test("every update names a ticket and says what to do, and has a unique key", () => {
  for (const u of UPDATES) {
    expect(u.ticket).toMatch(/^PPLT-\d+$/);
    expect(u.action.length).toBeGreaterThan(0);
  }
  expect(new Set(UPDATES.map(updateKey)).size).toBe(UPDATES.length);
});
