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

import { StepIcon } from "./StepIcon";
import type { JobDetail, JobStep } from "./types";

/** Small monospace label over a group, e.g. "STAGE 2 · 3 STEPS IN PARALLEL". */
function GroupLabel({ text, tone = "muted" }: { text: string; tone?: "muted" | "primary" }) {
  return (
    <p
      className={`m-0 font-mono text-[11px] uppercase ${tone === "primary" ? "text-primary-text" : "text-base-content/50"}`}
    >
      {text}
    </p>
  );
}

/** Status line colors: a paused step's line reads as a warning (Figma J.4). */
const STATUS_CLASS: Record<JobStep["state"], string> = {
  done: "text-base-content/70",
  running: "text-base-content/70",
  paused: "text-warning-text",
  failed: "text-error",
  stopped: "text-base-content/70",
  pending: "text-base-content/50",
};

/**
 * One step on the timeline: its icon on a rail that joins it to the next
 * step, then its number and name, how long it's taken, its agent and skill,
 * and its latest status line.
 */
function StepRow({ step, number, last }: { step: JobStep; number: number; last: boolean }) {
  const notStarted = step.state === "pending";
  return (
    <li className="flex gap-3">
      <span className="flex flex-col items-center gap-1 self-stretch">
        <StepIcon state={step.state} />
        {!last && <span aria-hidden="true" className="w-0.5 flex-1 bg-base-content/10" />}
      </span>
      <span className={`flex min-w-0 flex-1 flex-col gap-1 ${last ? "" : "pb-4"}`}>
        <span className="flex items-start justify-between gap-3">
          <span
            className={`min-w-0 text-[13px] font-semibold ${notStarted ? "text-base-content/70" : "text-base-content"}`}
          >
            {number}. {step.name}
          </span>
          <span className="shrink-0 font-mono text-[11px] text-base-content/50">
            {step.elapsed ?? <span aria-label="Not started">–</span>}
          </span>
        </span>
        <span className="text-xs text-base-content/70">{step.agent}</span>
        <span className={`font-mono text-xs ${STATUS_CLASS[step.state]}`}>{step.status}</span>
      </span>
    </li>
  );
}

/**
 * The Steps tab (Figma J.1, J.4, J.8). A workflow run groups its steps by
 * stage, with checkpoints between stages; a chat turn lists its steps flat and
 * ends with the step the agent will choose next.
 */
export function StepsTab({ detail, byStage }: { detail: JobDetail; byStage: boolean }) {
  const all = detail.stages.flatMap((stage) => stage.steps);
  const numberOf = (step: JobStep) => all.indexOf(step) + 1;
  const isLast = (step: JobStep) => !detail.nextStepAfter && step === all[all.length - 1];

  if (!byStage) {
    return (
      <ol className="m-0 flex list-none flex-col p-0" aria-label="Steps">
        {all.map((step) => (
          <StepRow key={numberOf(step)} step={step} number={numberOf(step)} last={isLast(step)} />
        ))}
        {detail.nextStepAfter !== undefined && (
          <li className="flex gap-3">
            <StepIcon state="pending" />
            <span className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold text-base-content/70">
                Next step chosen after this one
              </span>
              <span className="font-mono text-xs text-base-content/50">
                The agent decides from step {detail.nextStepAfter}’s result
              </span>
            </span>
          </li>
        )}
      </ol>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      {detail.stages.map((stage, i) => (
        <section key={i} aria-label={`Stage ${i + 1}`} className="flex flex-col gap-1.5">
          <GroupLabel
            text={
              stage.steps.length > 1
                ? `Stage ${i + 1} · ${stage.steps.length} steps in parallel`
                : `Stage ${i + 1}`
            }
          />
          <ol className="m-0 flex list-none flex-col p-0">
            {stage.steps.map((step) => (
              <StepRow key={numberOf(step)} step={step} number={numberOf(step)} last={isLast(step)} />
            ))}
          </ol>
          {stage.checkpointAfter && (
            <GroupLabel tone="primary" text={`Checkpoint · ${stage.checkpointAfter}`} />
          )}
        </section>
      ))}
    </div>
  );
}
