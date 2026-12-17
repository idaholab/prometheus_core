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

/* The plan card's task plan list, from the plan_ready payloads the
 * client-agent sends (orchestrator/task_plan.py `approval`). */
import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { dependencyOrder, parseTaskPlan, type Task } from "./taskPlan";
import { TaskPlanList } from "./TaskPlanList";

const NO_CHANGES = { added: [], removed: [], skipped: [], retitled: [] };

const PROPOSAL = {
  kind: "task_plan",
  intent: "A PNG with the word",
  steps: ["Create the SVG", "Convert it to PNG (after 1)"],
  task_plan: {
    goal: "A PNG with the word",
    version: 0,
    tasks: [
      { id: "a", title: "Create the SVG", status: "pending", depends_on: [] },
      { id: "b", title: "Convert it to PNG", status: "pending", depends_on: ["a"] },
    ],
    changes: NO_CHANGES,
    previous_titles: {},
  },
};

const REVISION = {
  kind: "task_plan",
  intent: "PNG conversion is unavailable.",
  steps: [],
  task_plan: {
    goal: "A PNG with the word",
    version: 1,
    tasks: [
      { id: "1", title: "Create the SVG", status: "completed", depends_on: [] },
      { id: "2", title: "Convert it to PNG", status: "skipped", depends_on: ["1"] },
      { id: "3", title: "Render a coarse JPEG", status: "in_progress", depends_on: ["1"] },
      { id: "5", title: "Check the JPEG", status: "failed", depends_on: [] },
    ],
    changes: { added: ["3"], removed: ["4"], skipped: ["2"], retitled: ["5"] },
    previous_titles: { "4": "Upload the PNG", "5": "Check the PNG" },
  },
};

function rows() {
  return within(screen.getByRole("list", { name: "Task plan" })).getAllByRole("listitem");
}

describe("parseTaskPlan", () => {
  test("reads a task plan and ignores other plans", () => {
    expect(parseTaskPlan(PROPOSAL)?.tasks.map((task) => task.id)).toEqual(["a", "b"]);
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

describe("TaskPlanList", () => {
  test("a proposal lists every task as not started, without numbers", () => {
    render(<TaskPlanList plan={parseTaskPlan(PROPOSAL)!} />);

    expect(rows().map((row) => row.textContent)).toEqual([
      "Not started: Create the SVG",
      "Not started: Convert it to PNG",
    ]);
    expect(document.querySelector('[data-state="pending"]')).not.toBeNull();
  });

  test("a task comes after the tasks it depends on", () => {
    const plan = parseTaskPlan({
      ...PROPOSAL,
      task_plan: { ...PROPOSAL.task_plan, tasks: [...PROPOSAL.task_plan.tasks].reverse() },
    })!;
    render(<TaskPlanList plan={plan} />);

    expect(rows().map((row) => row.textContent)).toEqual([
      "Not started: Create the SVG",
      "Not started: Convert it to PNG",
    ]);
  });

  test("a change marks new, skipped, renamed and removed tasks", () => {
    render(<TaskPlanList plan={parseTaskPlan(REVISION)!} />);

    expect(rows().map((row) => row.textContent)).toEqual([
      "Done: Create the SVG",
      "Skipped: Convert it to PNGskipped",
      "Running: Render a coarse JPEGnew",
      "Failed: Check the JPEGwas: Check the PNGrenamed",
      "Removed: Upload the PNGremoved",
    ]);
  });
});
