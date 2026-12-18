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

/* The orchestrator's task plan as the plan card reads it from the opaque `plan` of a
 * plan_ready reply (client-agent orchestrator/task_plan.py `approval`). */

export const TASK_STATUSES = ["pending", "in_progress", "completed", "failed", "skipped"] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface Task {
  id: string;
  title: string;
  status: TaskStatus;
  depends_on: string[];
}

export interface TaskPlan {
  goal: string;
  tasks: Task[];
  /** Task ids by change; `restored` tasks were skipped in the approved plan. */
  changes: { added: string[]; removed: string[]; skipped: string[]; retitled: string[]; restored: string[] };
  /** The approved titles of removed and retitled tasks. */
  previous_titles: Record<string, string>;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** The task plan of a plan_ready reply, or null when the plan is not one. */
export function parseTaskPlan(plan: unknown): TaskPlan | null {
  const body = record(plan);
  if (body.kind !== "task_plan") return null;
  const raw = record(body.task_plan);
  if (!Array.isArray(raw.tasks)) return null;
  const tasks: Task[] = raw.tasks.flatMap((item) => {
    const task = record(item);
    if (typeof task.id !== "string" || typeof task.title !== "string") return [];
    const status =
      typeof task.status === "string" && (TASK_STATUSES as readonly string[]).includes(task.status)
        ? (task.status as TaskStatus)
        : "pending";
    return [{ id: task.id, title: task.title, status, depends_on: strings(task.depends_on) }];
  });
  const changes = record(raw.changes);
  const previous = record(raw.previous_titles);
  return {
    goal: typeof raw.goal === "string" ? raw.goal : "",
    tasks,
    changes: {
      added: strings(changes.added),
      removed: strings(changes.removed),
      skipped: strings(changes.skipped),
      retitled: strings(changes.retitled),
      restored: strings(changes.restored),
    },
    previous_titles: Object.fromEntries(
      Object.entries(previous).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    ),
  };
}

/**
 * The tasks, ordered so that each comes after the tasks it depends on and otherwise
 * kept in the plan's order. A dependency on a task not in the list is ignored; a cycle
 * keeps the rest in the plan's order.
 */
export function dependencyOrder(tasks: Task[]): Task[] {
  const ids = new Set(tasks.map((task) => task.id));
  const placed = new Set<string>();
  const ordered: Task[] = [];
  let rest = [...tasks];
  while (rest.length > 0) {
    const next =
      rest.find((task) => task.depends_on.every((id) => placed.has(id) || !ids.has(id))) ?? rest[0];
    ordered.push(next);
    placed.add(next.id);
    rest = rest.filter((task) => task !== next);
  }
  return ordered;
}
