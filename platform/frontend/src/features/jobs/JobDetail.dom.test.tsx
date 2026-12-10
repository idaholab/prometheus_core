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

/* The job detail as a user meets it in the Jobs Console (Figma J.1, J.4,
 * J.8): the header and its links, the status strip, the Steps tab for a
 * workflow run and a chat turn, and canceling a job. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, expect, test } from "vitest";
import { LayoutJobsConsole } from "./LayoutJobsConsole";
import { sortJobs, tabCounts, tabOf, type JobTab } from "./jobProgress";
import { cancelJob } from "./jobStatus";
import type { Job, JobStep } from "./types";

const step = (name: string, state: JobStep["state"], status = "", elapsed?: string): JobStep => ({
  name,
  state,
  agent: `${name} Agent · skill`,
  status,
  elapsed,
});

const BY_STAGE: Job = {
  id: "JOB-1",
  title: "Material analysis",
  status: "running",
  meta: "WORKFLOW material v1",
  byStage: true,
  segments: [{ state: "done" }, { state: "running", stepsDone: 1, stepsTotal: 2 }, { state: "pending" }],
  time: "24m 10s",
  startedAt: 0,
  detail: {
    source: { kind: "workflow", name: "material v1" },
    startedBy: "Dr. A. Vance",
    started: "Today 10:42",
    stages: [
      { steps: [step("Retrieve", "done", "14 properties", "1m 02s")] },
      {
        steps: [
          step("Radiation", "done", "dose rate ok", "6m 40s"),
          step("Corrosion", "running", "2 of 3 temperatures", "17m"),
        ],
        checkpointAfter: "SME review before stage 3",
      },
      { steps: [step("Report", "pending", "Waiting on stage 2")] },
    ],
    artifacts: [{ name: "material_data.json", type: "JSON", step: 1 }],
  },
};

const CHAT_TURN: Job = {
  id: "JOB-2",
  title: "Compare alloys",
  status: "running",
  meta: "CHAT TURN · “Thermal RC-7”",
  stepsSoFar: 2,
  time: "4m 12s",
  startedAt: 0,
  detail: {
    source: { kind: "chat", name: "Thermal RC-7" },
    startedBy: "Dr. A. Vance",
    started: "Today 10:50",
    stages: [
      {
        steps: [
          step("Retrieve", "done", "", "0m 48s"),
          step("Corrosion (Alloy 690)", "running", "Fitting", "1m"),
        ],
      },
    ],
    nextStepAfter: 2,
    artifacts: [],
  },
};

const PAUSED: Job = {
  id: "JOB-3",
  title: "Mesh validation",
  status: "needs-input",
  meta: "MESH · waiting on your approval",
  segments: [{ state: "done" }, { state: "paused" }],
  time: "4m",
  startedAt: 0,
  detail: {
    source: { kind: "workflow", name: "mesh v1" },
    startedBy: "Dr. A. Vance",
    started: "Today 11:02",
    waiting: { on: "a review", for: "4m" },
    stages: [
      {
        steps: [
          step("Mesh generation", "done", "", "5m"),
          step("Mesh quality check", "paused", "aspect ratio 3.2"),
        ],
      },
    ],
    artifacts: [],
  },
};

const FINISHED: Job = {
  id: "JOB-4",
  title: "Mesh refinement",
  status: "finished",
  meta: "MESH-REFINE · Mesh Generator",
  segments: [{ state: "done" }],
  time: "32m 10s",
  startedAt: 0,
  detail: {
    source: { kind: "workflow", name: "refine v2" },
    startedBy: "M. Ortiz",
    started: "Nov 17, 10:42",
    stages: [{ steps: [step("Refine", "done", "", "32m")] }],
    artifacts: [],
  },
};

/** The console with its state held the way PageJobsConsole holds it. */
function Console({ initial, tab }: { initial: Job[]; tab: JobTab }) {
  const [jobs, setJobs] = useState(initial);
  const [selectedId, setSelectedId] = useState(initial[0].id);
  const sorted = sortJobs(jobs);
  return (
    <LayoutJobsConsole
      hasJobs
      jobs={tab === "all" ? sorted : sorted.filter((j) => tabOf(j.status) === tab)}
      counts={tabCounts(jobs)}
      tab={tab}
      onTabChange={() => {}}
      query=""
      onQueryChange={() => {}}
      range="all"
      onRangeChange={() => {}}
      selectedId={selectedId}
      onSelect={setSelectedId}
      onCancel={(id) => setJobs((all) => all.map((j) => (j.id === id ? cancelJob(j) : j)))}
      onRerun={() => {}}
      onOpenJob={() => {}}
      knownJobs={new Set()}
      paths={{ conversation: "/chat", workflows: "/workflows", approvalQueue: "/approval-queue" }}
    />
  );
}

function renderConsole(jobs: Job[], tab: JobTab = "all") {
  const router = createMemoryRouter(
    [
      { path: "/jobs", element: <Console initial={jobs} tab={tab} /> },
      { path: "/chat", element: <p>Chat page</p> },
      { path: "/workflows", element: <p>Workflows page</p> },
      { path: "/approval-queue", element: <p>Approval Queue page</p> },
    ],
    { initialEntries: ["/jobs"] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

// jsdom has no modal dialogs, so stand in for them, as the other dialog tests
// do: showModal and close just set the open attribute.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

const details = () => within(screen.getByRole("region", { name: "Job details" }));

// Behavior: a workflow run's header names its workflow, who started it and
// when, and how long it's run; the strip says where it is; the Steps tab
// groups its steps by stage, says which run in parallel, shows the checkpoint,
// and lists what it's made so far.
test("a workflow run shows its header, strip, stages and artifacts", () => {
  renderConsole([BY_STAGE]);

  expect(details().getByRole("heading", { name: "Material analysis" })).toBeInTheDocument();
  expect(details().getByRole("link", { name: "material v1" })).toHaveAttribute("href", "/workflows");
  expect(details().getByRole("definition", { name: "Started by" })).toHaveTextContent("Dr. A. Vance");
  expect(details().getByRole("definition", { name: "Elapsed" })).toHaveTextContent("24m 10s");
  expect(details().getByRole("status")).toHaveTextContent(
    "Stage 2 of 3 · Radiation, Corrosion in parallel · 1 of 2 done",
  );

  const stage2 = details().getByRole("region", { name: "Stage 2" });
  expect(stage2).toHaveTextContent("Stage 2 · 2 steps in parallel");
  expect(
    within(stage2)
      .getAllByRole("listitem")
      .map((li) => li.textContent),
  ).toEqual([expect.stringContaining("2. Radiation"), expect.stringContaining("3. Corrosion")]);
  expect(stage2).toHaveTextContent("Checkpoint · SME review before stage 3");
  expect(details().getByRole("region", { name: "Stage 3" })).toHaveTextContent("Not started: 4. Report");
  expect(details().getByRole("region", { name: "Artifacts so far" })).toHaveTextContent(
    "material_data.jsonJSONStep 1",
  );
});

// Behavior: a chat turn says which chat it came from, has no View workflow,
// lists its steps flat with no stages, and ends with the step the agent will
// choose next.
test("a chat turn lists its steps and the next one to be chosen", () => {
  renderConsole([CHAT_TURN]);

  expect(details().getByRole("link", { name: "Thermal RC-7" })).toHaveAttribute("href", "/chat");
  expect(details().queryByRole("button", { name: "View workflow" })).not.toBeInTheDocument();
  expect(details().queryByRole("region", { name: /^Stage/ })).not.toBeInTheDocument();
  expect(details().getByRole("list", { name: "Steps" })).toHaveTextContent("Next step chosen after this one");
  expect(details().getByText("The agent decides from step 2’s result")).toBeInTheDocument();
  expect(details().getByRole("status")).toHaveTextContent("Step 2 · Corrosion (Alloy 690) · no fixed total");
});

// Behavior: a job waiting on a review says what it's waiting on, and the
// strip's button opens the Approval Queue.
test("a paused job sends you to the Approval Queue", async () => {
  const user = userEvent.setup();
  const router = renderConsole([PAUSED]);

  expect(details().getByRole("status")).toHaveTextContent("Paused at step 2 · waiting on a review · 4m");
  expect(details().getByText("Paused:", { exact: false })).toBeInTheDocument();

  await user.click(details().getByRole("button", { name: "Review in Approval Queue" }));
  expect(router.state.location.pathname).toBe("/approval-queue");
});

// Behavior: the header buttons open the job's conversation and its workflow.
test("Open conversation and View workflow go where they say", async () => {
  const user = userEvent.setup();
  const router = renderConsole([BY_STAGE]);

  await user.click(details().getByRole("button", { name: "View workflow" }));
  expect(router.state.location.pathname).toBe("/workflows");

  await router.navigate("/jobs");
  await user.click(await screen.findByRole("button", { name: "Open conversation" }));
  expect(router.state.location.pathname).toBe("/chat");
});

// Behavior: a running job's Artifacts tab lists what it's made so far, with
// no later jobs yet, since it has no record; it opens on Steps.
test("a running job's Artifacts tab, before it has a record", async () => {
  const user = userEvent.setup();
  renderConsole([BY_STAGE]);

  expect(details().getByRole("tab", { name: "Steps" })).toHaveAttribute("aria-selected", "true");
  expect(details().queryByRole("tab", { name: "Provenance" })).not.toBeInTheDocument();
  await user.click(details().getByRole("tab", { name: "Artifacts 1" }));

  expect(details().getByRole("listitem", { name: "material_data.json" })).toHaveTextContent("Step 1");
  expect(details().getByText("No later jobs used these outputs.")).toBeInTheDocument();
});

// Behavior: a finished chat turn's Provenance has no workflow row, since it
// didn't come from one; its Versions start with the steps.
test("a chat turn's Provenance has no workflow row", () => {
  renderConsole([
    {
      ...CHAT_TURN,
      status: "finished",
      detail: {
        ...CHAT_TURN.detail!,
        artifacts: [{ name: "materials.json", type: "JSON", step: 1 }],
        record: {
          inputs: [{ name: "alloys", value: "SS316, Alloy 690" }],
          versions: [{ label: "step 1", value: "Data Agent v1.0" }],
          events: [],
          usedBy: [],
        },
      },
    },
  ]);

  const versions = details().getByRole("region", { name: "Versions" });
  expect(versions).not.toHaveTextContent("workflow");
  expect(versions).toHaveTextContent("step 1Data Agent v1.0");
});

// Behavior: picking another job switches the whole panel to it.
test("switching jobs switches the panel", async () => {
  const user = userEvent.setup();
  renderConsole([BY_STAGE, FINISHED]);

  await user.click(screen.getByRole("button", { name: /Mesh refinement/ }));

  expect(details().getByRole("heading", { name: "Mesh refinement" })).toBeInTheDocument();
  expect(details().getByRole("definition", { name: "Duration" })).toHaveTextContent("32m 10s");
  expect(details().getByRole("status")).toHaveTextContent("1 of 1 steps · 32m 10s · Finished");
  expect(details().queryByRole("button", { name: "Cancel job" })).not.toBeInTheDocument();
});

// Behavior: Cancel job asks first; keeping it changes nothing. Confirming
// stops the job, and it reads as canceled in the panel, on its card and in the
// tab counts, and can't be canceled again.
test("canceling a job asks first, then marks it canceled everywhere", async () => {
  const user = userEvent.setup();
  renderConsole([BY_STAGE, FINISHED]);

  expect(screen.getByRole("tab", { name: "Active 1" })).toBeInTheDocument();

  await user.click(details().getByRole("button", { name: "Cancel job" }));
  const dialog = screen.getByRole("dialog", { name: "Cancel JOB-1?" });
  await user.click(within(dialog).getByRole("button", { name: "Keep running" }));
  expect(details().getByRole("status")).toHaveTextContent("Stage 2 of 3");

  await user.click(details().getByRole("button", { name: "Cancel job" }));
  await user.click(
    within(screen.getByRole("dialog", { name: "Cancel JOB-1?" })).getByRole("button", { name: "Cancel job" }),
  );

  expect(details().getByRole("status")).toHaveTextContent("Canceled · 1 of 3 stages done");
  expect(details().getByText("Canceled")).toBeInTheDocument();
  expect(details().queryByRole("button", { name: "Cancel job" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Material analysis/ })).toHaveTextContent(
    "Canceled at stage 2 of 3",
  );
  expect(screen.getByRole("tab", { name: "Active 0" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Finished 2" })).toBeInTheDocument();
  // The stopped step says so in its icon's spoken label and its status line,
  // and keeps the time it ran.
  expect(details().getByRole("region", { name: "Stage 2" })).toHaveTextContent(
    "Stopped: 3. Corrosion17mCorrosion Agent · skillStopped when the job was canceled",
  );
});

// Behavior: the Cancel job button is gone once the job is canceled, so focus
// moves to the job's heading instead of falling back to the page.
test("after a cancel, focus goes to the job's heading", async () => {
  const user = userEvent.setup();
  renderConsole([BY_STAGE]);

  await user.click(details().getByRole("button", { name: "Cancel job" }));
  await user.click(
    within(screen.getByRole("dialog", { name: "Cancel JOB-1?" })).getByRole("button", { name: "Cancel job" }),
  );

  expect(details().getByRole("heading", { name: "Material analysis" })).toHaveFocus();
});

// Behavior: on the Active tab a canceled job moves to Finished and its panel
// closes, so focus moves to the job list to pick the next job.
test("after a cancel takes the job off the tab, focus goes to the list", async () => {
  const user = userEvent.setup();
  renderConsole([BY_STAGE], "active");

  await user.click(details().getByRole("button", { name: "Cancel job" }));
  await user.click(
    within(screen.getByRole("dialog", { name: "Cancel JOB-1?" })).getByRole("button", { name: "Cancel job" }),
  );

  expect(details().getByText("No job selected")).toBeInTheDocument();
  expect(screen.getByRole("tabpanel", { name: "Active jobs" })).toHaveFocus();
});
