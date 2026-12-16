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

import assert from "node:assert/strict";
import { test } from "vitest";
import { checkKnownIssues, judgeScan, knownCounts, type FoundViolation, type KnownIssue } from "./a11yScan";

const SCREENS = ["Home", "Jobs Console"];

const issue = (overrides: Partial<KnownIssue> = {}): KnownIssue => ({
  rule: "select-name",
  screens: "all",
  themes: ["light", "dark"],
  elements: 2,
  ticket: "PPLT-123",
  note: "",
  ...overrides,
});

const found = (rule: string, count: number, impact = "critical"): FoundViolation => ({
  rule,
  impact,
  targets: Array.from({ length: count }, (_, i) => `#el${i}`),
});

test("a_scan_that_matches_its_known_issues_passes", () => {
  assert.deepEqual(judgeScan([found("select-name", 2)], [issue()], "Home", "dark"), []);
});

test("a_clean_scan_with_no_known_issues_passes", () => {
  assert.deepEqual(judgeScan([], [], "Home", "light"), []);
});

test("a_new_serious_or_critical_violation_fails_and_names_its_elements", () => {
  const [serious] = judgeScan([found("color-contrast", 1, "serious")], [], "Home", "light");
  assert.match(serious, /new serious violation color-contrast on 1 element\(s\): #el0/);
  assert.equal(judgeScan([found("button-name", 1, "critical")], [], "Home", "light").length, 1);
});

test("moderate_and_minor_violations_are_not_judged", () => {
  assert.deepEqual(
    judgeScan([found("region", 3, "moderate"), found("x", 1, "minor")], [], "Home", "light"),
    [],
  );
});

test("more_elements_than_known_fails_so_a_second_case_cant_hide_behind_the_first", () => {
  const [problem] = judgeScan([found("select-name", 3)], [issue()], "Home", "light");
  assert.match(problem, /on 3 element\(s\), more than the 2 known/);
});

test("fewer_elements_than_known_fails_so_the_entry_is_lowered", () => {
  const [problem] = judgeScan([found("select-name", 1)], [issue()], "Home", "light");
  assert.match(problem, /fewer than the 2 known: lower or remove/);
});

test("a_fixed_violation_fails_until_it_is_removed_from_the_list", () => {
  const [problem] = judgeScan([], [issue()], "Home", "light");
  assert.match(problem, /select-name no longer happens here: remove it/);
});

test("a_known_issue_only_covers_its_own_screens_and_themes", () => {
  const onHomeInLight = issue({ screens: ["Home"], themes: ["light"] });
  assert.equal(judgeScan([found("select-name", 2)], [onHomeInLight], "Home", "dark").length, 1);
  assert.equal(judgeScan([found("select-name", 2)], [onHomeInLight], "Jobs Console", "light").length, 1);
  assert.deepEqual(judgeScan([], [onHomeInLight], "Jobs Console", "light"), []);
});

test("issues_for_the_same_rule_on_different_screens_add_up_only_where_both_apply", () => {
  const issues = [
    issue({ elements: 2 }),
    issue({ screens: ["Home"], themes: ["light"], elements: 1, rule: "x" }),
  ];
  assert.deepEqual(
    [...knownCounts(issues, "Home", "light")],
    [
      ["select-name", 2],
      ["x", 1],
    ],
  );
  assert.deepEqual([...knownCounts(issues, "Jobs Console", "light")], [["select-name", 2]]);
});

test("the_list_needs_a_real_ticket_a_known_screen_and_no_duplicates", () => {
  assert.deepEqual(checkKnownIssues([issue()], SCREENS), []);
  const [ticket] = checkKnownIssues([issue({ ticket: "PPLT-TBD" })], SCREENS);
  assert.match(ticket, /ticket "PPLT-TBD" isn't a backlog item/);
  assert.match(checkKnownIssues([issue({ screens: ["Nowhere"] })], SCREENS)[0], /no screen named "Nowhere"/);
  assert.match(
    checkKnownIssues([issue(), issue({ screens: ["Home"] })], SCREENS)[0],
    /listed twice for Home/,
  );
  assert.match(checkKnownIssues([issue({ elements: 0 })], SCREENS)[0], /at least 1/);
  assert.match(checkKnownIssues([issue({ themes: [] })], SCREENS)[0], /no theme/);
});
