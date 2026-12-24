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

/* Reading the task plan from a plan_ready payload, and listing its tasks in dependency
 * order (taskPlan.ts). */
import { describe, expect, test } from "vitest";
import { dependencyOrder, parseTaskPlan, type Task } from "./taskPlan";

const NO_CHANGES = { added: [], removed: [], skipped: [], retitled: [], restored: [] };

describe("parseTaskPlan", () => {
  test("reads a task plan and ignores other plans", () => {
    const plan = {
      kind: "task_plan",
      steps: ["Create the SVG", "Convert it to PNG (after 1)"],
      task_plan: {
        goal: "A PNG with the word",
        tasks: [
          { id: "a", title: "Create the SVG", status: "pending", depends_on: [] },
          { id: "b", title: "Convert it to PNG", status: "pending", depends_on: ["a"] },
        ],
        changes: NO_CHANGES,
        previous_titles: {},
      },
    };

    expect(parseTaskPlan(plan)?.tasks.map((task) => task.id)).toEqual(["a", "b"]);
    expect(parseTaskPlan({ steps: [{ agent: "a", description: "b" }] })).toBeNull();
    expect(parseTaskPlan({ kind: "task_plan" })).toBeNull();
    expect(parseTaskPlan(undefined)).toBeNull();
  });

  test("drops malformed tasks and fields instead of failing", () => {
    const plan = parseTaskPlan({
      kind: "task_plan",
      task_plan: {
        tasks: [{ id: "1", title: "Keep", status: "weird", depends_on: ["x", 3] }, { id: 2 }, "junk"],
        changes: { added: "1" },
        previous_titles: { "1": 5 },
      },
    });

    expect(plan).toEqual({
      goal: "",
      tasks: [{ id: "1", title: "Keep", status: "pending", depends_on: ["x"] }],
      changes: NO_CHANGES,
      previous_titles: {},
    });
  });
});

describe("dependencyOrder", () => {
  const task = (id: string, ...depends_on: string[]): Task => ({
    id,
    title: id,
    status: "pending",
    depends_on,
  });
  const ids = (tasks: Task[]) => dependencyOrder(tasks).map((t) => t.id);

  test("puts each task after the tasks it depends on, otherwise keeps the plan's order", () => {
    expect(
      ids([task("report", "mesh", "thermal"), task("mesh"), task("thermal", "mesh"), task("notes")]),
    ).toEqual(["mesh", "thermal", "report", "notes"]);
  });

  test("ignores a dependency on a task not in the list and survives a cycle", () => {
    expect(ids([task("a", "gone"), task("b")])).toEqual(["a", "b"]);
    expect(ids([task("a", "b"), task("b", "a"), task("c")])).toEqual(["c", "a", "b"]);
  });
});
