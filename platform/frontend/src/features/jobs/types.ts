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

/** Where a job is, as the list shows it (Figma J.1). */
export type JobStatus = "queued" | "running" | "needs-input" | "failed" | "finished";

/** Where one step (or stage) of a job is; each draws its own step bar segment. */
export type StepState = "done" | "running" | "paused" | "failed" | "pending";

/** One segment of a job's step bar: a step, or a stage of steps run together. */
export interface JobSegment {
  state: StepState;
  /** Percent through a running step, only when the agent reports one. */
  percent?: number;
  /** For a stage: how many of its steps are done, and how many it has. */
  stepsDone?: number;
  stepsTotal?: number;
}

export interface Job {
  id: string;
  title: string;
  status: JobStatus;
  /** The line under the title, e.g. the workflow and agent, or the chat it came from. */
  meta: string;
  /** One per step, or per stage when `byStage` is set. Leave out for a chat turn with no plan. */
  segments?: JobSegment[];
  /** The segments are stages (Figma J.1, "progress by stage"). */
  byStage?: boolean;
  /** For a job with no plan: how many steps it has taken so far (Figma J.8). */
  stepsSoFar?: number;
  /** Elapsed time or age, already formatted, e.g. "18m 04s" or "2h ago". */
  time: string;
  /** When the job started, as milliseconds since the epoch; the date range filters on it. */
  startedAt: number;
}
