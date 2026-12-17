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

/* The orchestrator's task plan as a task list, inside the plan card: a proposal (every
 * task pending) or a change to the approved plan, with each change marked. The plan
 * arrives as the opaque `plan.task_plan` of a plan_ready reply; see
 * docs/design/orchestrator-task-plan.md. */
import { Circle, CircleCheck, CircleDot, CircleSlash, CircleX, type LucideIcon } from "lucide-react";
import { Tag } from "@/components/ui/Tag";
import type { TaskPlan, TaskStatus } from "./taskPlan";

const STATUS: Record<TaskStatus, { icon: LucideIcon; label: string; className: string }> = {
  pending: { icon: Circle, label: "Pending", className: "text-content-subtle" },
  in_progress: { icon: CircleDot, label: "In progress", className: "text-primary-ink" },
  completed: { icon: CircleCheck, label: "Done", className: "text-success-ink" },
  failed: { icon: CircleX, label: "Failed", className: "text-error-ink" },
  skipped: { icon: CircleSlash, label: "Skipped", className: "text-content-subtle" },
};

export function TaskPlanList({ plan }: { plan: TaskPlan }) {
  const position = new Map(plan.tasks.map((task, index) => [task.id, index + 1]));
  const { added, removed, skipped, retitled } = plan.changes;
  return (
    <ol aria-label="Task plan" className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
      {plan.tasks.map((task, index) => {
        const status = STATUS[task.status];
        const after = task.depends_on.map((id) => position.get(id)).filter((n) => n !== undefined);
        const previous = retitled.includes(task.id) ? plan.previous_titles[task.id] : undefined;
        return (
          <li key={task.id} className="flex items-start gap-2">
            <status.icon aria-hidden="true" size={16} className={`mt-0.5 shrink-0 ${status.className}`} />
            <span className="sr-only">{status.label}: </span>
            <span className="w-5 shrink-0 tabular-nums text-content-subtle">{index + 1}.</span>
            <span className="min-w-0 flex-1">
              <span className="text-base-content">{task.title}</span>
              {after.length > 0 && <span className="text-content-subtle"> (after {after.join(", ")})</span>}
              {previous && <span className="block text-xs text-content-subtle">was: {previous}</span>}
            </span>
            {added.includes(task.id) && <Tag label="new" />}
            {skipped.includes(task.id) && <Tag label="skipped" />}
            {previous && <Tag label="renamed" />}
          </li>
        );
      })}
      {removed.map((id) => (
        <li key={`removed-${id}`} className="flex items-start gap-2">
          <CircleX aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-content-subtle" />
          <span className="w-5 shrink-0" />
          <span className="min-w-0 flex-1 text-content-subtle line-through">
            {plan.previous_titles[id] ?? id}
          </span>
          <Tag label="removed" />
        </li>
      ))}
    </ol>
  );
}
