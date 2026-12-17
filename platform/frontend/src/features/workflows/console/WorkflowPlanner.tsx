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

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { SplitButton } from "@/components/ui/SplitButton";
import { BUILDER_MODES, type BuilderMode } from "@/features/workflows/builderMode";
import {
  WorkflowGraph,
  type WorkflowGraphNode,
  type WorkflowGraphWire,
} from "@/features/workflows/graph/WorkflowGraph";
import type { WorkflowInputs } from "@/lib/api/types";
import { RunInputsForm } from "./RunInputsForm";

export interface WorkflowPlan {
  /** Breadcrumb above the graph, e.g. ["Chat", "Workflow Plan", "comprehensive_material_analysis"]. */
  path: string[];
  /** Orchestrator state shown opposite the path, e.g. "Orchestrator: Active | Mode: DAG". */
  status: string;
  nodes: WorkflowGraphNode[];
  wires: WorkflowGraphWire[];
  agents: number;
  /** Display string, e.g. "1h 15m"; null when the template sets none, and the row is hidden. */
  pipelineTime: string | null;
  /** Display string, e.g. "2". */
  checkpoints: string;
  /** The chat pauses for the user's approval before the workflow runs. */
  requiresApproval: boolean;
  /** The plan's workflow template, e.g. "Comprehensive Material Analysis", named in Modify Plan's menu. */
  templateName: string;
  /** The `id` (input path) of each input field, the optional ones marked " (optional)". */
  inputs: string[];
  /** The inputs as form fields, which the run form asks for before the run starts. */
  inputFields: WorkflowInputs;
  outputs: string[];
}

/**
 * Sizes go on each element: the base layer sets span and li font-size, so it isn't inherited.
 * `empty` is shown instead of the list when `files` is empty.
 */
function FileList({ label, files, empty }: { label: string; files: string[]; empty?: string }) {
  return (
    <div className="flex flex-col gap-2">
      <SectionLabel as="h3">{label}</SectionLabel>
      {files.length === 0 && empty ? (
        <p className="m-0 text-[11px] leading-4 text-content-subtle">{empty}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {files.map((file) => (
            <li key={file} className="break-all text-[11px] leading-4 text-base-content">
              • {file}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Workflow Execution Planner (Figma D.1): the plan's path, its summary and
 * actions, and its graph.
 *
 * - From xl (1280px), as in D.1: the graph on the left, the summary in a column
 *   on the right.
 * - Below xl the summary moves between the path and the graph, as a compact
 *   band (columns from md), so the totals and actions sit above the tall graph
 *   and the graph gets the panel's full width.
 * - Below lg (1024px) the graph keeps its D.1 size and scrolls sideways in its
 *   own area instead of shrinking to fit.
 *
 * DOM order follows the stacked order. "Modify Plan" is a split button
 * (PPLT-409 D.1): its main click calls `onModifyPlan("run")` and its menu
 * offers both modes. "Approve & Execute Pipeline" runs the template: at once
 * when it has no required inputs, else after the run form (RunInputsForm),
 * which opens in its place. While the run starts the button (or the form's
 * Run) shows it and can't be pressed again; if it can't start, the error
 * shows above the actions and the buttons work again.
 */
export function WorkflowPlanner({
  plan,
  onModifyPlan,
  onRun,
}: {
  plan: WorkflowPlan;
  onModifyPlan?: (mode: BuilderMode) => void;
  /** Starts the run with the input values given, by field id. Resolves with why it couldn't start, or null once it has. */
  onRun: (inputs: Record<string, unknown>) => Promise<string | null>;
}) {
  const [formOpen, setFormOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  // Set by Cancel: focus goes back to the button that opened the form, once it's back
  const [refocus, setRefocus] = useState<object>();
  const approveRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (refocus) approveRef.current?.querySelector("button")?.focus();
  }, [refocus]);

  const run = async (inputs: Record<string, unknown>) => {
    // A second press can't land while starting: the buttons are disabled then
    setStarting(true);
    setRunError(null);
    let error: string | null;
    try {
      error = await onRun(inputs);
    } catch {
      error = "The run couldn't start.";
    }
    setStarting(false);
    setRunError(error);
  };

  const modifyOptions = (["run", "template"] as const).map((mode) => ({
    label: BUILDER_MODES[mode].option,
    description: BUILDER_MODES[mode].description(plan.templateName),
    onClick: () => onModifyPlan?.(mode),
  }));

  return (
    <div className="grid grid-cols-1 overflow-hidden rounded-lg border border-line bg-base-200 xl:grid-cols-[minmax(0,1fr)_340px] xl:grid-rows-[auto_1fr]">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-5 uppercase xl:col-start-1 xl:row-start-1 xl:pb-4">
        {/* Segments wrap at the slashes, never mid-word. */}
        <span className="flex min-w-0 flex-wrap gap-x-1.5">
          {plan.path.map((segment, i) => (
            <span key={segment} className="break-all text-[10px] leading-3 tracking-widest text-primary-ink">
              {i > 0 && "/ "}
              {segment}
            </span>
          ))}
        </span>
        <span className="text-[10px] leading-3 text-content-subtle">{plan.status}</span>
      </div>

      <aside className="flex flex-col gap-5 border-y border-line p-5 md:grid md:grid-cols-3 md:items-start md:gap-x-10 xl:col-start-2 xl:row-span-2 xl:row-start-1 xl:flex xl:items-stretch xl:border-y-0 xl:border-l xl:p-6">
        <div className="flex flex-col gap-2.5">
          <SectionLabel as="h3">Plan Summary</SectionLabel>
          <dl className="m-0 flex flex-col gap-2 text-[13px]">
            <div className="flex justify-between gap-2">
              <dt className="text-content-subtle">Total Agents Involved</dt>
              <dd className="m-0 text-base-content">
                {plan.agents} {plan.agents === 1 ? "Agent" : "Agents"}
              </dd>
            </div>
            {plan.pipelineTime !== null && (
              <div className="flex justify-between gap-2">
                <dt className="text-content-subtle">Pipeline Time</dt>
                <dd className="m-0 text-primary-ink">{plan.pipelineTime}</dd>
              </div>
            )}
            <div className="flex justify-between gap-2">
              <dt className="text-content-subtle">Checkpoints</dt>
              <dd className="m-0 text-primary-ink">{plan.checkpoints}</dd>
            </div>
            {plan.requiresApproval && (
              <div className="flex justify-between gap-2">
                <dt className="text-content-subtle">Approval</dt>
                <dd className="m-0 text-primary-ink">Required before run</dd>
              </div>
            )}
          </dl>
        </div>
        <FileList label="Input Requirements" files={plan.inputs} empty="No inputs needed" />
        <FileList label="Expected Outputs" files={plan.outputs} />
        <div className="grid gap-2.5 md:col-span-3 md:grid-cols-2 xl:grid-cols-1 xl:pt-5">
          {/* Read out as the run starts, which the buttons' busy state alone isn't */}
          <p role="status" className="sr-only">
            {starting ? "Starting the run..." : ""}
          </p>
          {runError && (
            <Alert tone="error" title="The run didn't start" className="md:col-span-2 xl:col-span-1">
              {runError}
            </Alert>
          )}
          {formOpen ? (
            <div className="md:col-span-2 xl:col-span-1">
              <RunInputsForm
                inputs={plan.inputFields}
                busy={starting}
                onRun={(inputs) => void run(inputs)}
                onCancel={() => {
                  setFormOpen(false);
                  setRunError(null);
                  setRefocus({});
                }}
              />
            </div>
          ) : (
            <div ref={approveRef} className="grid">
              <Button
                label="Approve & Execute Pipeline"
                variant="primary"
                wide
                loading={starting}
                onClick={() => {
                  if (plan.inputFields.required.length === 0) void run({});
                  else setFormOpen(true);
                }}
              />
            </div>
          )}
          <SplitButton
            label="Modify Plan"
            outline
            wide
            onClick={() => onModifyPlan?.("run")}
            options={modifyOptions}
          />
        </div>
      </aside>

      <div className="overflow-x-auto p-5 xl:col-start-1 xl:row-start-2 xl:pt-0">
        <WorkflowGraph nodes={plan.nodes} wires={plan.wires} className="h-157 w-full min-w-193 lg:min-w-0" />
      </div>
    </div>
  );
}
