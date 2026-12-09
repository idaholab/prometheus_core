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

/** Where a job is, as the list shows it (Figma J.1). Canceled is a job someone stopped. */
export type JobStatus = "queued" | "running" | "needs-input" | "failed" | "finished" | "canceled";

/**
 * Where one step (or stage) of a job is; each draws its own step bar segment.
 * Stopped is a step that was running or paused when someone canceled the job.
 */
export type StepState = "done" | "running" | "paused" | "failed" | "stopped" | "pending";

/** One segment of a job's step bar: a step, or a stage of steps run together. */
export interface JobSegment {
  state: StepState;
  /** Percent through a running step, only when the agent reports one. */
  percent?: number;
  /** For a stage: how many of its steps are done, and how many it has. */
  stepsDone?: number;
  stepsTotal?: number;
}

/** One step of a job, as the Steps tab lists it (Figma J.1, J.4, J.8). */
export interface JobStep {
  name: string;
  state: StepState;
  /** The agent and skill that ran it, e.g. "Data Agent · retrieve_material". */
  agent: string;
  /** The latest status line, e.g. "Fitting rate model · 2 of 3 temperatures". */
  status: string;
  /** How long it took or has taken, already formatted; leave out for a step not started. */
  elapsed?: string;
}

/** A group of steps for a workflow run; steps in a stage run in parallel. */
export interface JobStage {
  steps: JobStep[];
  /** A review before the next stage starts, e.g. "SME review before stage 3". */
  checkpointAfter?: string;
}

/** A file a job has made so far, and the step that made it. */
export interface JobArtifact {
  name: string;
  type: string;
  step: number;
}

/** What the detail panel shows about a job beyond its card. */
export interface JobDetail {
  /** Where it came from: a workflow (with a link) or a chat. */
  source: { kind: "workflow"; name: string } | { kind: "chat"; name: string };
  startedBy: string;
  /** When it started, already formatted, e.g. "Today 10:42". */
  started: string;
  /** Workflow runs group their steps into stages; chat turns list them flat. */
  stages: JobStage[];
  /** A chat turn with no plan: the agent picks the next step after this one. */
  nextStepAfter?: number;
  artifacts: JobArtifact[];
  /** For a job waiting on input: what it's waiting on, and for how long. */
  waiting?: { on: string; for: string };
  /** For a failed job: the step it failed at, by name. */
  failedAt?: string;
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
  /** What the detail panel shows; leave out to show the job's title only. */
  detail?: JobDetail;
}
