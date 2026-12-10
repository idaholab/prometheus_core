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

/* What a finished or failed job offers: its tabs and which opens first, the
 * popover behind its strip, re-running it and the record it exports. */
import { describe, expect, test } from "vitest";
import { defaultTab, detailTabs, exportRecord, hasEnded, nextJobId, popoverFor, rerunJob } from "./jobRecord";
import type { Job, JobDetail, JobRecord } from "./types";

const RECORD: JobRecord = {
  inputs: [{ name: "max_cells", value: "50,000" }],
  versions: [{ label: "step 1", value: "Mesh Generator v1.8", image: "7d30…b19f" }],
  events: [{ time: "10:42:05", actor: { kind: "person", name: "Dr. A. Vance" }, action: "started the job" }],
  usedBy: ["JOB-9"],
};

const detail = (over: Partial<JobDetail> = {}): JobDetail => ({
  source: { kind: "workflow", name: "wf v1" },
  startedBy: "Dr. A. Vance",
  started: "Today 10:42",
  stages: [
    { steps: [{ name: "Mesh", state: "done", agent: "Mesh Generator", status: "50k cells", elapsed: "6m" }] },
  ],
  artifacts: [{ name: "mesh.vtk", type: "VTK", step: 1 }],
  ...over,
});

const job = (over: Partial<Job>): Job => ({
  id: "JOB-7",
  title: "Mesh refinement",
  status: "finished",
  meta: "",
  time: "32m 10s",
  startedAt: 0,
  segments: [{ state: "done" }],
  detail: detail({ record: RECORD }),
  ...over,
});

// Behavior: only finished and failed jobs have ended.
test("hasEnded is for finished and failed jobs", () => {
  expect(hasEnded("finished")).toBe(true);
  expect(hasEnded("failed")).toBe(true);
  expect(["queued", "running", "needs-input", "canceled"].some((s) => hasEnded(s as Job["status"]))).toBe(
    false,
  );
});

describe("detailTabs and defaultTab", () => {
  // Behavior: a job with artifacts and a record has all three tabs, the
  // artifacts tab with its count; a finished or failed one opens on Provenance.
  test("an ended job with a record opens on Provenance", () => {
    expect(detailTabs(job({}))).toEqual([
      { id: "steps", label: "Steps" },
      { id: "artifacts", label: "Artifacts", count: 1 },
      { id: "provenance", label: "Provenance" },
    ]);
    expect(defaultTab(job({}))).toBe("provenance");
    expect(defaultTab(job({ status: "failed" }))).toBe("provenance");
  });

  // Behavior: a tab only shows when it has something; a running job, or one
  // with no record, opens on Steps.
  test("tabs only show with content; others open on Steps", () => {
    const bare = job({ detail: detail({ artifacts: [] }) });
    expect(detailTabs(bare)).toEqual([{ id: "steps", label: "Steps" }]);
    expect(defaultTab(bare)).toBe("steps");
    expect(defaultTab(job({ status: "running" }))).toBe("steps");
    expect(detailTabs(job({ detail: undefined }))).toEqual([{ id: "steps", label: "Steps" }]);
  });
});

describe("popoverFor", () => {
  // Behavior: a paused job's Details explain why, with its checkpoint, who
  // it's assigned to and how long it's waited (Figma J.6).
  test("a paused job's Details", () => {
    const paused = job({
      status: "needs-input",
      time: "4m",
      detail: detail({
        waiting: { on: "a review", for: "4m" },
        pause: { reason: "Aspect ratio is above 3.0.", checkpoint: "CKP-8841", assignedTo: "Reviewers" },
      }),
    });
    expect(popoverFor(paused)).toEqual({
      label: "Details",
      content: {
        kind: "info",
        title: "Paused · waiting on a review",
        body: "Aspect ratio is above 3.0.",
        rows: [
          { label: "Checkpoint", value: "CKP-8841" },
          { label: "Assigned to", value: "Reviewers" },
          { label: "Waiting", value: "4m" },
        ],
      },
    });
  });

  // Behavior: with no waiting detail, the popover falls back to "you" and the job's time.
  test("a paused job with no waiting detail", () => {
    const paused = job({
      status: "needs-input",
      time: "6m",
      detail: detail({ pause: { reason: "r", checkpoint: "CKP-1", assignedTo: "A" } }),
    });
    const content = popoverFor(paused)!.content;
    expect(content.title).toBe("Paused · waiting on you");
    expect(content.kind === "info" && content.rows?.[2]).toEqual({ label: "Waiting", value: "6m" });
  });

  // Behavior: a failed job's View error shows who reported it and what (Figma J.7).
  test("a failed job's View error", () => {
    const failed = job({
      status: "failed",
      detail: detail({
        failedAt: "Load case solve",
        error: { reportedBy: "FEA Solver v2.2", message: "Diverged." },
      }),
    });
    expect(popoverFor(failed)).toEqual({
      label: "View error",
      content: {
        kind: "error",
        title: "Failed · Load case solve",
        source: "ERROR · reported by FEA Solver v2.2",
        message: "Diverged.",
      },
    });
    const unnamed = job({ status: "failed", detail: detail({ error: { reportedBy: "X", message: "m" } }) });
    expect(popoverFor(unnamed)!.content.title).toBe("Failed");
  });

  // Behavior: other jobs, or ones with nothing to explain, have no link.
  test("nothing to explain, no link", () => {
    expect(popoverFor(job({}))).toBeUndefined();
    expect(popoverFor(job({ status: "needs-input" }))).toBeUndefined();
    expect(popoverFor(job({ status: "failed" }))).toBeUndefined();
    expect(popoverFor(job({ status: "failed", detail: undefined }))).toBeUndefined();
  });
});

// Behavior: a re-run is a new queued job with the same inputs and title,
// started now by whoever re-ran it, with nothing done, made or recorded yet.
test("rerunJob starts a fresh run with the same inputs", () => {
  const failed = job({
    status: "failed",
    meta: "STRESS-QUAL-WELD · failed at Load case solve",
    segments: [{ state: "done" }, { state: "failed" }],
    detail: detail({
      failedAt: "Solve",
      duration: "14m 51s",
      error: { reportedBy: "X", message: "m" },
      record: RECORD,
    }),
  });
  const rerun = rerunJob(failed, "JOB-8", 1000, "M. Ortiz");

  expect(rerun).toMatchObject({
    id: "JOB-8",
    title: "Mesh refinement",
    status: "queued",
    startedAt: 1000,
    time: "0m",
    // Where it came from stays; how the old run went doesn't.
    meta: "STRESS-QUAL-WELD · re-run of JOB-7",
  });
  expect(rerun.segments).toEqual([{ state: "pending" }, { state: "pending" }]);
  expect(rerun.detail).toMatchObject({ startedBy: "M. Ortiz", started: "Just now", artifacts: [] });
  expect(rerun.detail?.record).toBeUndefined();
  expect(rerun.detail?.duration).toBeUndefined();
  expect(rerun.detail?.error).toBeUndefined();
  expect(rerun.detail?.failedAt).toBeUndefined();
  expect(rerun.detail?.stages[0].steps[0]).toEqual({
    name: "Mesh",
    state: "pending",
    agent: "Mesh Generator",
    status: "Not started",
    elapsed: undefined,
  });
  // The job it came from is left as it was.
  expect(failed.status).toBe("failed");
});

// Behavior: a re-run of a chat turn starts at zero steps; one with no detail has none.
test("rerunJob on a chat turn or a job with no detail", () => {
  const turn = rerunJob(job({ segments: undefined, stepsSoFar: 3 }), "JOB-9", 0, "A");
  expect(turn.stepsSoFar).toBe(0);
  expect(turn.segments).toBeUndefined();
  expect(rerunJob(job({ detail: undefined }), "JOB-9", 0, "A").detail).toBeUndefined();
});

// Behavior: the next ID is one past the highest in the list.
test("nextJobId counts on from the highest", () => {
  expect(nextJobId([job({ id: "JOB-4031" }), job({ id: "JOB-4033" }), job({ id: "JOB-3988" })])).toBe(
    "JOB-4034",
  );
  expect(nextJobId([])).toBe("JOB-1");
});

// Behavior: the export holds what the page shows: header, inputs, versions,
// steps, artifacts, events and later jobs, as valid JSON.
test("exportRecord holds the record shown on the page", () => {
  const exported = JSON.parse(exportRecord(job({})));
  expect(exported).toMatchObject({
    id: "JOB-7",
    title: "Mesh refinement",
    status: "finished",
    source: { kind: "workflow", name: "wf v1" },
    startedBy: "Dr. A. Vance",
    duration: "32m 10s",
    inputs: RECORD.inputs,
    versions: RECORD.versions,
    events: RECORD.events,
    usedBy: ["JOB-9"],
  });
  expect(exported.steps).toHaveLength(1);
  expect(exported.artifacts).toHaveLength(1);

  // A job with no detail still exports, with empty lists.
  expect(JSON.parse(exportRecord(job({ detail: undefined })))).toMatchObject({
    inputs: [],
    steps: [],
    artifacts: [],
    events: [],
  });

  // An ended job's card shows its age; the record holds its run time, as the header does.
  const ended = job({ time: "2h ago", detail: detail({ record: RECORD, duration: "14m 51s" }) });
  expect(JSON.parse(exportRecord(ended)).duration).toBe("14m 51s");
});
