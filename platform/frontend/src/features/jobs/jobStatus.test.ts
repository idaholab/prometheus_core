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

/* What the job detail says: the status strip lines of Figma J.1, J.4 and
 * J.8, which jobs can be canceled, and what canceling changes. */
import { describe, expect, test } from "vitest";
import { canCancel, cancelJob, stripText, stripTone, timeLabel } from "./jobStatus";
import { footerText, pillFor, tabOf } from "./jobProgress";
import type { Job, JobDetail, JobStep } from "./types";

const step = (name: string, state: JobStep["state"]): JobStep => ({
  name,
  state,
  agent: "Agent · skill",
  status: "",
});

const detail = (over: Partial<JobDetail> = {}): JobDetail => ({
  source: { kind: "workflow", name: "wf v1" },
  startedBy: "Dr. A. Vance",
  started: "Today 10:42",
  stages: [],
  artifacts: [],
  ...over,
});

const job = (over: Partial<Job>): Job => ({
  id: "JOB-1",
  title: "A job",
  status: "running",
  meta: "",
  time: "24m 10s",
  startedAt: 0,
  ...over,
});

describe("stripText", () => {
  // Behavior: a workflow run by stage names the stage's parallel steps and
  // how many are done (Figma J.1).
  test("a stage of parallel steps", () => {
    const run = job({
      byStage: true,
      segments: [{ state: "done" }, { state: "running", stepsDone: 1, stepsTotal: 3 }, { state: "pending" }],
      detail: detail({
        stages: [
          { steps: [step("Retrieve Material", "done")] },
          { steps: [step("Radiation", "done"), step("Corrosion", "running"), step("Thermal", "running")] },
          { steps: [step("Synthesize Report", "pending")] },
        ],
      }),
    });
    expect(stripText(run)).toBe("Stage 2 of 3 · Radiation, Corrosion, Thermal in parallel · 1 of 3 done");
  });

  // Behavior: a stage of one step names it without "in parallel".
  test("a stage of one step", () => {
    const run = job({
      byStage: true,
      segments: [{ state: "done" }, { state: "running" }],
      detail: detail({
        stages: [
          { steps: [step("Retrieve Material", "done")] },
          { steps: [step("Synthesize Report", "running")] },
        ],
      }),
    });
    expect(stripText(run)).toBe("Stage 2 of 2 · Synthesize Report");
  });

  // Behavior: a step-by-step run names the running step and its reported percent.
  test("a running step with a percent", () => {
    const run = job({
      segments: [{ state: "done" }, { state: "running", percent: 68 }, { state: "pending" }],
      detail: detail({
        stages: [
          {
            steps: [
              step("Mesh", "done"),
              step("Thermal-hydraulic solve", "running"),
              step("Report", "pending"),
            ],
          },
        ],
      }),
    });
    expect(stripText(run)).toBe("Step 2 of 3 · Thermal-hydraulic solve · 68%");
  });

  // Behavior: a chat turn has no fixed total, so the strip says so (Figma J.8).
  test("a chat turn with no plan", () => {
    const turn = job({
      stepsSoFar: 3,
      detail: detail({
        source: { kind: "chat", name: "Thermal Analysis RC-7" },
        stages: [{ steps: [step("Retrieve", "done"), step("Corrosion (Alloy 690)", "running")] }],
      }),
    });
    expect(stripText(turn)).toBe(
      "Step 3 · Corrosion (Alloy 690) · no fixed total: the agent picks each next step",
    );
  });

  // Behavior: a paused job says where and what it's waiting on (Figma J.4).
  test("a job waiting on a review", () => {
    const paused = job({
      status: "needs-input",
      time: "4m",
      segments: [{ state: "done" }, { state: "paused" }, { state: "pending" }],
      detail: detail({ waiting: { on: "a review", for: "4m" } }),
    });
    expect(stripText(paused)).toBe("Paused at step 2 · waiting on a review · 4m");
  });

  test.each<[string, Partial<Job>, string]>([
    [
      "failed",
      {
        status: "failed",
        time: "2h ago",
        segments: [{ state: "done" }, { state: "failed" }],
        detail: detail({ failedAt: "Load case solve" }),
      },
      "Failed at step 2 · Load case solve · 2h ago",
    ],
    [
      "finished",
      { status: "finished", time: "32m 10s", segments: [{ state: "done" }, { state: "done" }] },
      "2 of 2 steps · 32m 10s · Finished",
    ],
    [
      "queued",
      { status: "queued", time: "3m", segments: [{ state: "pending" }] },
      "Queued · 3m · starts when a worker is free",
    ],
    [
      "canceled",
      { status: "canceled", segments: [{ state: "done" }, { state: "pending" }] },
      "Canceled · 1 of 2 steps done",
    ],
    ["a canceled chat turn", { status: "canceled", stepsSoFar: 2 }, "Canceled"],
    // Fallbacks for a job whose detail is missing or partial.
    [
      "a paused job with no detail",
      { status: "needs-input", time: "6m", segments: [{ state: "paused" }] },
      "Paused at step 1 · waiting on you · 6m",
    ],
    [
      "a failed job with no detail",
      { status: "failed", time: "1h ago", segments: [{ state: "failed" }] },
      "Failed at step 1 · 1h ago",
    ],
    [
      "a chat turn with no detail",
      { stepsSoFar: undefined },
      "Step 0 · no fixed total: the agent picks each next step",
    ],
    [
      "a running step with no detail or percent",
      { segments: [{ state: "done" }, { state: "running" }] },
      "Step 2 of 2",
    ],
    [
      "a stage with no detail or step count",
      { byStage: true, segments: [{ state: "done" }, { state: "running" }] },
      "Stage 2 of 2",
    ],
    [
      "a stage with none of its steps done",
      { byStage: true, segments: [{ state: "running", stepsTotal: 2 }] },
      "Stage 1 of 1 · 0 of 2 done",
    ],
    [
      "the next step when none is running yet",
      { segments: [{ state: "done" }, { state: "pending" }] },
      "Step 2 of 2",
    ],
    ["running with every step done", { segments: [{ state: "done" }, { state: "done" }] }, "Step 2 of 2"],
    // A finished chat turn has no plan, so it counts the steps it took, not "0 of 0".
    ["a finished chat turn", { status: "finished", time: "1m", stepsSoFar: 3 }, "3 steps · 1m · Finished"],
    [
      "a finished chat turn of one step",
      { status: "finished", time: "1m", stepsSoFar: 1 },
      "1 step · 1m · Finished",
    ],
    ["a finished chat turn with no step count", { status: "finished", time: "1m" }, "1m · Finished"],
    // A chat turn has no steps to count, so it doesn't say "at step 0".
    [
      "a paused chat turn",
      { status: "needs-input", time: "2m", stepsSoFar: 2 },
      "Paused · waiting on you · 2m",
    ],
    ["a failed chat turn", { status: "failed", time: "5m ago", stepsSoFar: 2 }, "Failed · 5m ago"],
  ])("%s", (_name, over, text) => {
    expect(stripText(job(over))).toBe(text);
  });
});

// Behavior: the strip's tone has the card's meanings; running and canceled are neutral.
test("stripTone follows the status", () => {
  expect(stripTone("needs-input")).toBe("warning");
  expect(stripTone("failed")).toBe("error");
  expect(stripTone("finished")).toBe("success");
  expect(stripTone("running")).toBe("neutral");
  expect(stripTone("canceled")).toBe("neutral");
});

// Behavior: the header's time reads as a run time for a job that ran, and as
// an age for one that is queued or failed, so it never says "Duration 2h ago".
test("timeLabel names the time by status", () => {
  expect(timeLabel("running")).toBe("Elapsed");
  expect(timeLabel("needs-input")).toBe("Elapsed");
  expect(timeLabel("queued")).toBe("Queued");
  expect(timeLabel("failed")).toBe("Failed");
  expect(timeLabel("finished")).toBe("Duration");
  expect(timeLabel("canceled")).toBe("Duration");
});

// Behavior: only jobs that haven't ended can be canceled.
test("canCancel is for jobs still going", () => {
  expect(["queued", "running", "needs-input"].every((s) => canCancel(s as Job["status"]))).toBe(true);
  expect(["failed", "finished", "canceled"].some((s) => canCancel(s as Job["status"]))).toBe(false);
});

// Behavior: canceling stops what was running or waiting, keeps what was done,
// and the job then reads as canceled everywhere: its pill, its footer, and
// the Finished tab.
test("cancelJob stops the job and it reads as canceled", () => {
  const before = job({
    segments: [{ state: "done" }, { state: "running", percent: 40 }, { state: "pending" }],
    detail: detail({
      waiting: { on: "a review", for: "4m" },
      stages: [{ steps: [step("Mesh", "done"), step("Solve", "running"), step("Report", "pending")] }],
    }),
  });
  const after = cancelJob(before);

  expect(after.status).toBe("canceled");
  expect(after.segments?.map((s) => s.state)).toEqual(["done", "pending", "pending"]);
  expect(after.segments?.[1].percent).toBeUndefined();
  expect(after.detail?.waiting).toBeUndefined();
  expect(after.detail?.stages[0].steps.map((s) => s.state)).toEqual(["done", "pending", "pending"]);
  expect(after.detail?.stages[0].steps[1].status).toBe("Stopped when the job was canceled");
  expect(pillFor(after.status)).toEqual({ label: "Canceled", tone: "neutral" });
  expect(footerText(after)).toEqual({ text: "Canceled at step 2 of 3", error: false });
  expect(tabOf(after.status)).toBe("finished");
  // The job it came from is left as it was.
  expect(before.status).toBe("running");
});

// Behavior: a job canceled after its last step finished says all were done.
test("a job canceled with every step done", () => {
  const all = cancelJob(job({ segments: [{ state: "done" }, { state: "done" }] }));
  expect(footerText(all)).toEqual({ text: "Canceled at step 2 of 2", error: false });
  expect(stripText(all)).toBe("Canceled · 2 of 2 steps done");
});

// Behavior: canceling a job with no detail or steps still marks it canceled.
test("cancelJob on a job with no detail", () => {
  const after = cancelJob(job({ stepsSoFar: 1 }));
  expect(after.status).toBe("canceled");
  expect(after.detail).toBeUndefined();
  expect(after.segments).toBeUndefined();
});

// Behavior: a canceled chat turn says how far it got instead of "so far".
test("a canceled chat turn's footer", () => {
  expect(footerText(cancelJob(job({ stepsSoFar: 3 })))).toEqual({
    text: "Canceled after 3 steps",
    error: false,
  });
});
