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

/* What the job detail says, worked out from the job (Figma J.1, J.4, J.8):
 * the status strip's line and tone, which actions a job offers, and what
 * canceling a job changes. */
import type { StatusStripTone } from "@/components/ui/StatusStrip";
import type { Job, JobSegment, JobStatus } from "./types";

/** Jobs that haven't ended can still be canceled. */
export function canCancel(status: JobStatus): boolean {
  return status === "queued" || status === "running" || status === "needs-input";
}

/** The status strip's tone, by the same meanings as the card. */
export function stripTone(status: JobStatus): StatusStripTone {
  if (status === "needs-input") return "warning";
  if (status === "failed") return "error";
  if (status === "finished") return "success";
  return "neutral";
}

/**
 * The header's label for `job.time`, which is a run time for a job that ran
 * and an age for one that hasn't run or has failed ("2h ago").
 */
export function timeLabel(status: JobStatus): string {
  if (status === "running" || status === "needs-input") return "Elapsed";
  if (status === "queued") return "Queued";
  if (status === "failed") return "Failed";
  return "Duration";
}

/** How many segments are done. */
const doneCount = (segments: readonly JobSegment[]) => segments.filter((s) => s.state === "done").length;

/** The status strip's one line for a job. */
export function stripText(job: Job): string {
  const { segments, detail } = job;
  const unit = job.byStage ? "Stage" : "Step";
  const total = segments?.length ?? 0;
  // "at step 2" when the job has steps to count; a chat turn with no plan has none.
  const where = (state: JobSegment["state"]) =>
    segments ? ` at ${unit.toLowerCase()} ${segments.findIndex((s) => s.state === state) + 1}` : "";
  const waitingOn = detail?.waiting?.on ?? "you";
  const waitingFor = detail?.waiting?.for ?? job.time;

  switch (job.status) {
    case "queued":
      return `Queued · ${job.time} · starts when a worker is free`;
    case "needs-input":
      return `Paused${where("paused")} · waiting on ${waitingOn} · ${waitingFor}`;
    case "failed":
      return `Failed${where("failed")}${detail?.failedAt ? ` · ${detail.failedAt}` : ""} · ${job.time}`;
    case "finished": {
      if (segments) return `${total} of ${total} ${unit.toLowerCase()}s · ${job.time} · Finished`;
      // A chat turn with no plan has no total, only the steps it took.
      const n = job.stepsSoFar;
      return `${n ? `${n} ${n === 1 ? "step" : "steps"} · ` : ""}${job.time} · Finished`;
    }
    case "canceled":
      return segments
        ? `Canceled · ${doneCount(segments)} of ${total} ${unit.toLowerCase()}s done`
        : "Canceled";
    case "running": {
      if (!segments) {
        const step = job.stepsSoFar ?? 0;
        const current = detail?.stages.flatMap((s) => s.steps).find((s) => s.state === "running");
        return `Step ${step}${current ? ` · ${current.name}` : ""} · no fixed total: the agent picks each next step`;
      }
      const position = (state: JobSegment["state"]) => segments.findIndex((s) => s.state === state) + 1;
      const index = position("running") || position("pending") || total;
      const segment = segments[index - 1];
      if (job.byStage) {
        const stage = detail?.stages[index - 1];
        const names = stage?.steps.map((s) => s.name).join(", ");
        const parallel = (stage?.steps.length ?? 0) > 1 ? " in parallel" : "";
        const done = segment.stepsTotal ? ` · ${segment.stepsDone ?? 0} of ${segment.stepsTotal} done` : "";
        return `Stage ${index} of ${total}${names ? ` · ${names}${parallel}` : ""}${done}`;
      }
      const step = detail?.stages.flatMap((s) => s.steps)[index - 1];
      const percent = segment.percent !== undefined ? ` · ${segment.percent}%` : "";
      return `Step ${index} of ${total}${step ? ` · ${step.name}` : ""}${percent}`;
    }
  }
}

/**
 * The job after someone cancels it: whatever was running or waiting stops.
 * Its steps read as stopped; its step bar segments empty, as for steps not run.
 */
export function cancelJob(job: Job): Job {
  const stop = (state: JobSegment["state"]) =>
    state === "running" || state === "paused" ? "pending" : state;
  return {
    ...job,
    status: "canceled",
    segments: job.segments?.map((s) => ({ ...s, state: stop(s.state), percent: undefined })),
    detail: job.detail && {
      ...job.detail,
      waiting: undefined,
      stages: job.detail.stages.map((stage) => ({
        ...stage,
        steps: stage.steps.map((step) =>
          step.state === "running" || step.state === "paused"
            ? { ...step, state: "stopped" as const, status: "Stopped when the job was canceled" }
            : step,
        ),
      })),
    },
  };
}
