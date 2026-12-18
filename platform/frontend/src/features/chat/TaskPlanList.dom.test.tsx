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
import { parseTaskPlan } from "./taskPlan";
import { TaskPlanList } from "./TaskPlanList";

const NO_CHANGES = { added: [], removed: [], skipped: [], retitled: [], restored: [] };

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
      { id: "6", title: "Write the notes", status: "pending", depends_on: [] },
    ],
    changes: { added: ["3"], removed: ["4"], skipped: ["2"], retitled: ["5"], restored: ["6"] },
    previous_titles: { "4": "Upload the PNG", "5": "Check the PNG" },
  },
};

function rows() {
  return within(screen.getByRole("list", { name: "Task plan" })).getAllByRole("listitem");
}

describe("TaskPlanList", () => {
  test("a proposal lists every task as not started, without numbers", () => {
    render(<TaskPlanList plan={parseTaskPlan(PROPOSAL)!} />);

    expect(rows().map((row) => row.textContent)).toEqual([
      "Not started: Create the SVG",
      "Not started: Convert it to PNG",
    ]);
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

  test("a change marks new, skipped, restored, renamed and removed tasks", () => {
    render(<TaskPlanList plan={parseTaskPlan(REVISION)!} />);

    expect(rows().map((row) => row.textContent)).toEqual([
      "Done: Create the SVG",
      "Skipped: Convert it to PNGskipped",
      "Running: Render a coarse JPEGnew",
      "Failed: Check the JPEGwas: Check the PNGrenamed",
      "Not started: Write the notesrestored",
      "Removed: Upload the PNGremoved",
    ]);
  });
});
