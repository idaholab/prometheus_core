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

/* What a job card says, from the job: the footer lines and step bar fill of
 * Figma J.1 and J.8, the card and pill colors, the tabs and the sort. */
import { describe, expect, test } from "vitest";
import {
  cardTone,
  footerText,
  inDateRange,
  pillFor,
  segmentFill,
  sortJobs,
  tabCounts,
  tabOf,
  timeText,
} from "./jobProgress";
import type { Job } from "./types";

const job = (over: Partial<Job>): Job => ({
  id: "JOB-1",
  title: "A job",
  status: "running",
  meta: "",
  time: "1m",
  startedAt: 0,
  ...over,
});

describe("footerText", () => {
  // Behavior: each footer line reads as Figma J.1 and J.8 write it.
  test.each<[string, Partial<Job>, string]>([
    [
      "a step with an agent-reported percent",
      {
        segments: [
          { state: "done" },
          { state: "done" },
          { state: "running", percent: 68 },
          { state: "pending" },
        ],
      },
      "Step 3 of 4 · ~68% (agent-reported)",
    ],
    [
      "a running step with no percent",
      { segments: [{ state: "running" }, { state: "pending" }] },
      "Step 1 of 2 · Running",
    ],
    [
      "a stage of parallel steps",
      {
        byStage: true,
        segments: [
          { state: "done" },
          { state: "running", stepsDone: 1, stepsTotal: 3 },
          { state: "pending" },
        ],
      },
      "Stage 2 of 3 · 1 of 3 steps done",
    ],
    [
      "the next step when none is running yet",
      { segments: [{ state: "done" }, { state: "pending" }] },
      "Step 2 of 2 · Running",
    ],
    // Every step done but the job not marked finished yet: it's at its last step.
    [
      "running with every step done",
      { segments: [{ state: "done" }, { state: "done" }] },
      "Step 2 of 2 · Running",
    ],
    [
      "a stage with no steps done yet",
      { byStage: true, segments: [{ state: "done" }, { state: "running", stepsTotal: 3 }] },
      "Stage 2 of 2 · 0 of 3 steps done",
    ],
    ["a chat turn with no plan", { segments: undefined, stepsSoFar: 3 }, "3 steps so far · No plan"],
    ["a chat turn's first step", { segments: undefined, stepsSoFar: 1 }, "1 step so far · No plan"],
    ["a chat turn before its first step", { segments: undefined }, "0 steps so far · No plan"],
    [
      "a job paused at a checkpoint",
      { status: "needs-input", segments: [{ state: "done" }, { state: "paused" }, { state: "pending" }] },
      "Step 2 of 3 · Checkpoint",
    ],
    [
      "a queued job",
      { status: "queued", segments: [{ state: "pending" }, { state: "pending" }] },
      "Not started",
    ],
    ["a finished job", { status: "finished", segments: Array(4).fill({ state: "done" }) }, "4 of 4 steps"],
    [
      "a finished job by stage",
      { status: "finished", byStage: true, segments: Array(3).fill({ state: "done" }) },
      "3 of 3 stages",
    ],
  ])("%s", (_name, over, text) => {
    expect(footerText(job(over))).toEqual({ text, error: false });
  });

  // Behavior: a failed job says where it failed, never "Steps 1–2 of 3", and
  // the line reads as an error.
  test("a failed job says which step it failed at", () => {
    const failed = job({
      status: "failed",
      segments: [{ state: "done" }, { state: "failed" }, { state: "pending" }],
    });
    expect(footerText(failed)).toEqual({ text: "Failed at step 2 of 3", error: true });
  });
});

describe("segmentFill", () => {
  // Behavior: a running step fills only as far as the agent reports, and all
  // the way when it reports nothing; a stage fills as far as its steps are
  // done; other states are full or empty.
  test.each<[string, Parameters<typeof segmentFill>[0], number]>([
    ["done", { state: "done" }, 100],
    ["paused", { state: "paused" }, 100],
    ["failed", { state: "failed" }, 100],
    ["pending", { state: "pending" }, 0],
    ["stopped", { state: "stopped" }, 0],
    ["running, no percent", { state: "running" }, 100],
    ["running at 68%", { state: "running", percent: 68 }, 68],
    ["a stage 1 of 3 done", { state: "running", stepsDone: 1, stepsTotal: 3 }, 33],
    ["a stage with none done", { state: "running", stepsTotal: 3 }, 0],
  ])("%s", (_name, segment, fill) => {
    expect(segmentFill(segment)).toBe(fill);
  });
});

// Behavior: waiting and queued times carry their word; others are bare.
test("timeText labels waiting and queued times", () => {
  expect(timeText(job({ status: "needs-input", time: "4m" }))).toEqual({ label: "Waiting", value: "4m" });
  expect(timeText(job({ status: "queued", time: "3m" }))).toEqual({ label: "Queued", value: "3m" });
  expect(timeText(job({ status: "failed", time: "2h ago" }))).toEqual({ value: "2h ago" });
});

// Behavior: a job waiting on you gets the warning card and a failed one the
// error card; each status has its own pill, colored by meaning.
test("card tone and pill follow the status", () => {
  expect(cardTone("needs-input")).toBe("warning");
  expect(cardTone("failed")).toBe("error");
  expect(cardTone("running")).toBe("neutral");
  expect(pillFor("running")).toEqual({ label: "Running", tone: "progress" });
  expect(pillFor("needs-input")).toEqual({ label: "Needs input", tone: "warning" });
  expect(pillFor("failed")).toEqual({ label: "Failed", tone: "error" });
  expect(pillFor("queued")).toEqual({ label: "Queued", tone: "neutral" });
  expect(pillFor("finished")).toEqual({ label: "Finished", tone: "success" });
});

// Behavior: queued, running and waiting jobs are Active; the rest have their
// own tab, and All counts everything.
test("tabs and their counts", () => {
  expect(tabOf("queued")).toBe("active");
  expect(tabOf("needs-input")).toBe("active");
  expect(tabOf("finished")).toBe("finished");
  expect(tabOf("failed")).toBe("failed");
  const jobs = [
    job({ status: "running" }),
    job({ status: "queued" }),
    job({ status: "failed" }),
    job({ status: "finished" }),
  ];
  expect(tabCounts(jobs)).toEqual({ all: 4, active: 2, finished: 1, failed: 1 });
});

// Behavior: jobs waiting on you come first, then running, failed, queued and
// finished, keeping their order within a status.
test("sorts needs attention first", () => {
  const jobs = [
    job({ id: "done", status: "finished" }),
    job({ id: "run-a", status: "running" }),
    job({ id: "queued", status: "queued" }),
    job({ id: "fail", status: "failed" }),
    job({ id: "run-b", status: "running" }),
    job({ id: "wait", status: "needs-input" }),
  ];
  expect(sortJobs(jobs).map((j) => j.id)).toEqual(["wait", "run-a", "run-b", "fail", "queued", "done"]);
});

// Behavior: a range keeps the jobs that started within it, counting back
// from now; a job exactly at the edge is kept, and All time keeps everything.
test("inDateRange keeps the jobs that started within the range", () => {
  const now = Date.UTC(2026, 11, 4, 12);
  const hoursAgo = (h: number) => now - h * 60 * 60 * 1000;
  const jobs = [
    job({ id: "hour", startedAt: hoursAgo(1) }),
    job({ id: "day-edge", startedAt: hoursAgo(24) }),
    job({ id: "three-days", startedAt: hoursAgo(72) }),
    job({ id: "two-weeks", startedAt: hoursAgo(14 * 24) }),
    job({ id: "two-months", startedAt: hoursAgo(60 * 24) }),
  ];
  const ids = (range: Parameters<typeof inDateRange>[1]) => inDateRange(jobs, range, now).map((j) => j.id);

  expect(ids("day")).toEqual(["hour", "day-edge"]);
  expect(ids("week")).toEqual(["hour", "day-edge", "three-days"]);
  expect(ids("month")).toEqual(["hour", "day-edge", "three-days", "two-weeks"]);
  expect(ids("all")).toHaveLength(5);
});
