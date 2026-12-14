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

/* What a job card says and how it's colored, worked out from the job (Figma
 * J.1, J.8). Text is sentence case; the card upper-cases it with CSS. */
import type { ListCardTone } from "@/components/ui/ListCard";
import type { StatusPillTone } from "@/components/ui/StatusPill";
import type { Job, JobSegment, JobStatus } from "./types";

/** The status tabs over the list. "Active" holds everything not yet over. */
export type JobTab = "all" | "active" | "finished" | "failed";

/** Each tab's label, keyed so every tab must have one. */
export const JOB_TAB_LABELS: Record<JobTab, string> = {
  all: "All",
  active: "Active",
  finished: "Finished",
  failed: "Failed",
};

export const JOB_TABS = (Object.keys(JOB_TAB_LABELS) as JobTab[]).map((id) => ({
  id,
  label: JOB_TAB_LABELS[id],
}));

/** The tab a job belongs to, besides All. */
export function tabOf(status: JobStatus): Exclude<JobTab, "all"> {
  if (status === "finished" || status === "canceled") return "finished";
  if (status === "failed") return "failed";
  return "active";
}

/** How many jobs each tab holds. */
export function tabCounts(jobs: readonly Job[]): Record<JobTab, number> {
  const counts: Record<JobTab, number> = { all: jobs.length, active: 0, finished: 0, failed: 0 };
  for (const job of jobs) counts[tabOf(job.status)] += 1;
  return counts;
}

/** The date ranges over the list (Figma J.1, "Last 7 days" by default). */
export type DateRange = "day" | "week" | "month" | "all";

/** Each range's label, keyed so every range must have one. */
export const DATE_RANGE_LABELS: Record<DateRange, string> = {
  day: "Last 24 hours",
  week: "Last 7 days",
  month: "Last 30 days",
  all: "All time",
};

export const DATE_RANGES = (Object.keys(DATE_RANGE_LABELS) as DateRange[]).map((value) => ({
  value,
  label: DATE_RANGE_LABELS[value],
}));

const DAY_MS = 24 * 60 * 60 * 1000;
const RANGE_MS: Record<DateRange, number> = {
  day: DAY_MS,
  week: 7 * DAY_MS,
  month: 30 * DAY_MS,
  all: Infinity,
};

/** The jobs that started within the range, counting back from `now`. */
export function inDateRange(jobs: readonly Job[], range: DateRange, now: number): Job[] {
  return jobs.filter((job) => now - job.startedAt <= RANGE_MS[range]);
}

/** List order, "needs attention first": waiting on you, then running, failed, queued, finished, canceled. */
const RANK: Record<JobStatus, number> = {
  "needs-input": 0,
  running: 1,
  failed: 2,
  queued: 3,
  finished: 4,
  canceled: 5,
};

/** The jobs in list order. Jobs with the same status keep their order. */
export function sortJobs(jobs: readonly Job[]): Job[] {
  return [...jobs].sort((a, b) => RANK[a.status] - RANK[b.status]);
}

const PILL: Record<JobStatus, { label: string; tone: StatusPillTone }> = {
  queued: { label: "Queued", tone: "neutral" },
  running: { label: "Running", tone: "progress" },
  "needs-input": { label: "Needs input", tone: "warning" },
  failed: { label: "Failed", tone: "error" },
  finished: { label: "Finished", tone: "success" },
  canceled: { label: "Canceled", tone: "neutral" },
};

/** The status pill on a job's card. */
export const pillFor = (status: JobStatus) => PILL[status];

/** A job waiting on you gets the warning card, a failed one the error card. */
export function cardTone(status: JobStatus): ListCardTone {
  if (status === "needs-input") return "warning";
  if (status === "failed") return "error";
  return "neutral";
}

/** How much of a segment to fill, 0 to 100. A running step fills only as far
 * as the agent reports (all the way when it reports nothing), a stage as far
 * as its steps are done; finished, paused and failed ones fill completely. */
export function segmentFill(segment: JobSegment): number {
  if (segment.state === "pending" || segment.state === "stopped") return 0;
  if (segment.state !== "running") return 100;
  if (segment.stepsTotal) return Math.round(((segment.stepsDone ?? 0) / segment.stepsTotal) * 100);
  return segment.percent ?? 100;
}

/** The footer's left side, and whether it reads as an error. */
export function footerText(job: Job): { text: string; error: boolean } {
  const segments = job.segments;
  if (!segments) {
    const n = job.stepsSoFar ?? 0;
    const steps = `${n} ${n === 1 ? "step" : "steps"}`;
    if (job.status === "canceled") return { text: `Canceled after ${steps}`, error: false };
    return { text: `${steps} so far · No plan`, error: false };
  }

  const unit = job.byStage ? "Stage" : "Step";
  const total = segments.length;
  const position = (state: JobSegment["state"]) => segments.findIndex((s) => s.state === state) + 1;

  switch (job.status) {
    case "queued":
      return { text: "Not started", error: false };
    case "canceled":
      return { text: `Canceled at ${unit.toLowerCase()} ${stoppedAt(segments)} of ${total}`, error: false };
    case "finished":
      return { text: `${total} of ${total} ${unit.toLowerCase()}s`, error: false };
    case "failed":
      return { text: `Failed at ${unit.toLowerCase()} ${position("failed")} of ${total}`, error: true };
    case "needs-input":
      return { text: `${unit} ${position("paused")} of ${total} · Checkpoint`, error: false };
    case "running": {
      const at = position("running") || position("pending") || total;
      const current = segments[at - 1];
      const where = `${unit} ${at} of ${total}`;
      if (current.stepsTotal)
        return {
          text: `${where} · ${current.stepsDone ?? 0} of ${current.stepsTotal} steps done`,
          error: false,
        };
      if (current.percent !== undefined)
        return { text: `${where} · ~${current.percent}% (agent-reported)`, error: false };
      return { text: `${where} · Running`, error: false };
    }
  }
}

/** Where a canceled job stopped: the first step not done, or the last one. */
function stoppedAt(segments: readonly JobSegment[]): number {
  const at = segments.findIndex((s) => s.state !== "done");
  return at === -1 ? segments.length : at + 1;
}

/** The footer's right side: how long it's been waiting or queued, or its time. */
export function timeText(job: Job): { label?: string; value: string } {
  if (job.status === "needs-input") return { label: "Waiting", value: job.time };
  if (job.status === "queued") return { label: "Queued", value: job.time };
  return { value: job.time };
}
