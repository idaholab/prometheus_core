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

/** The pure logic of the workflow attached in the chat composer (Figma B′.11, B′.12). */

import type { Workflow, WorkflowInputField } from "@/lib/api/types";

/** The workflow attached to the next message: what its chip shows and its send carries. */
export interface ComposerWorkflow {
  workflowId: string;
  name: string;
  version: string;
}

export const toComposerWorkflow = (
  w: Pick<Workflow, "workflow_id" | "name" | "version">,
): ComposerWorkflow => ({
  workflowId: w.workflow_id,
  name: w.name,
  version: w.version,
});

/** A version as the menu and the chip show it: "v1.2.0", or as given when it already starts with "v". */
export const versionLabel = (version: string) => (/^v/i.test(version) ? version : `v${version}`);

/** How many workflows the add menu lists before "Browse all workflows…". */
export const RECENT_WORKFLOW_COUNT = 3;

const RECENT_KEY = "prometheus:recent-workflows";

/** The ids of the workflows this browser attached last, newest first. Empty when storage is unreadable. */
export function readRecentWorkflowIds(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Put `workflowId` first in this browser's recent workflows. Storage that can't be written is skipped. */
export function rememberRecentWorkflow(workflowId: string): void {
  const ids = [workflowId, ...readRecentWorkflowIds().filter((id) => id !== workflowId)].slice(0, 10);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(ids));
  } catch {
    // A private window or blocked storage: the menu falls back to the list's order
  }
}

/**
 * The workflows the add menu offers: the ones used last in this browser that
 * are still listed, newest first, then the rest in the list's order (by name),
 * `count` in all.
 */
export function recentWorkflows(
  list: Workflow[],
  recentIds: string[],
  count = RECENT_WORKFLOW_COUNT,
): Workflow[] {
  const byId = new Map(list.map((w) => [w.workflow_id, w]));
  const recent = recentIds.flatMap((id) => byId.get(id) ?? []);
  const rest = list.filter((w) => !recent.includes(w));
  return [...recent, ...rest].slice(0, count);
}

/** A workflow's slash command name, as the client-agent makes it (`workflow_slug` in workflow_library/naming.py). */
export function workflowCommandName(workflowId: string): string {
  return (
    workflowId
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "workflow"
  );
}

/** The listed workflow a `workflow` slash command runs, if the list has it. */
export function workflowForCommand(commandName: string, list: Workflow[]): Workflow | undefined {
  const name = commandName.toLowerCase();
  return list.find((w) => workflowCommandName(w.workflow_id) === name);
}

/** A unit as the hint shows it: "C" and "F" as degrees. */
const unitLabel = (unit: string) => (unit === "C" || unit === "F" ? `°${unit}` : unit);

/** A label after the first, lowercased unless it starts with an acronym ("ID", "pH" stays). */
function midSentence(label: string): string {
  return /^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label;
}

/** "a", "a and b", "a, b and c". */
function list(parts: string[]): string {
  return parts.length <= 1
    ? (parts[0] ?? "")
    : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * The message placeholder for a workflow with these required inputs: what the
 * message should give, then an example built from the inputs' examples, as
 * "Material ID and coolant temperature (°C), e.g. SS316, 300". Null with no
 * required input, so the composer keeps its usual placeholder.
 */
export function inputHint(required: WorkflowInputField[]): string | null {
  if (required.length === 0) return null;
  const needs = list(
    required.map((f, i) => {
      const label = i === 0 ? f.label : midSentence(f.label);
      return f.unit ? `${label} (${unitLabel(f.unit)})` : label;
    }),
  );
  const examples = required.flatMap((f) =>
    f.example === null || f.example === undefined || typeof f.example === "object" ? [] : [String(f.example)],
  );
  return examples.length > 0 ? `${needs}, e.g. ${examples.join(", ")}` : needs;
}
