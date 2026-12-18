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

/* The orchestrator's task plan inside the plan card: a proposal (every task not started)
 * or a change to the approved plan, with each change marked. Tasks are listed after the
 * tasks they depend on, without numbers, since independent tasks may run in any order.
 * State icons are the Jobs Console's (StepIcon). The plan arrives as the opaque
 * `plan.task_plan` of a plan_ready reply; see docs/design/orchestrator-task-plan.md. */
import { StepIcon, type StepState } from "@/components/ui/StepIcon";
import { Tag } from "@/components/ui/Tag";
import { dependencyOrder, type TaskPlan, type TaskStatus } from "./taskPlan";

/** Each task state as a step state, with the word a screen reader hears where it differs. */
const STATE: Record<TaskStatus, { state: StepState; label?: string }> = {
  pending: { state: "pending" },
  in_progress: { state: "running" },
  completed: { state: "done" },
  failed: { state: "failed" },
  skipped: { state: "stopped", label: "Skipped" },
};

export function TaskPlanList({ plan }: { plan: TaskPlan }) {
  const { added, removed, skipped, retitled, restored } = plan.changes;
  return (
    <ul aria-label="Task plan" className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
      {dependencyOrder(plan.tasks).map((task) => {
        const previous = retitled.includes(task.id) ? plan.previous_titles[task.id] : undefined;
        return (
          <li key={task.id} className="flex items-start gap-2">
            <span className="mt-px flex">
              <StepIcon {...STATE[task.status]} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="text-base-content">{task.title}</span>
              {previous && <span className="block text-xs text-content-subtle">was: {previous}</span>}
            </span>
            {added.includes(task.id) && <Tag label="new" />}
            {skipped.includes(task.id) && <Tag label="skipped" />}
            {restored.includes(task.id) && <Tag label="restored" />}
            {previous && <Tag label="renamed" />}
          </li>
        );
      })}
      {removed.map((id) => (
        <li key={`removed-${id}`} className="flex items-start gap-2">
          <span className="mt-px flex">
            <StepIcon state="stopped" label="Removed" />
          </span>
          <span className="min-w-0 flex-1 text-content-subtle line-through">
            {plan.previous_titles[id] ?? id}
          </span>
          <Tag label="removed" />
        </li>
      ))}
    </ul>
  );
}
