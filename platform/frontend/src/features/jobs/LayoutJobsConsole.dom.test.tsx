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

/* The Jobs Console as a user meets it (Figma J.1, J.5, J.8): the job list,
 * searching it, the status tabs, picking a job, and the empty page. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test } from "vitest";
import { LayoutJobsConsole } from "./LayoutJobsConsole";
import { inDateRange, sortJobs, tabCounts, tabOf, type DateRange, type JobTab } from "./jobProgress";
import { cancelJob } from "./jobStatus";
import type { Job } from "./types";

const NOW = Date.UTC(2026, 11, 4, 12);
const HOUR = 60 * 60 * 1000;

const JOBS: Job[] = [
  {
    id: "JOB-1",
    title: "Thermal solve",
    status: "running",
    meta: "TH-COUPLED · Thermal Modeler",
    segments: [{ state: "done" }, { state: "running", percent: 40 }],
    time: "5m",
    startedAt: NOW - HOUR,
  },
  {
    id: "JOB-2",
    title: "Mesh validation",
    status: "needs-input",
    meta: "MESH-VAL · waiting on your approval",
    segments: [{ state: "done" }, { state: "paused" }],
    time: "4m",
    startedAt: NOW - 2 * HOUR,
  },
  {
    id: "JOB-3",
    title: "Nozzle stress",
    status: "failed",
    meta: "STRESS-QUAL · FEA Analyst",
    segments: [{ state: "failed" }, { state: "pending" }],
    time: "2h ago",
    startedAt: NOW - 30 * HOUR,
  },
  {
    id: "JOB-4",
    title: "Mesh refinement",
    status: "finished",
    meta: "MESH-REFINE · Mesh Generator",
    segments: [{ state: "done" }],
    time: "32m",
    startedAt: NOW - 10 * 24 * HOUR,
  },
];

/** The layout with its state held the way PageJobsConsole holds it. */
function Console({ jobs: initial }: { jobs: Job[] }) {
  const [jobs, setJobs] = useState(initial);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<JobTab>("all");
  const [range, setRange] = useState<DateRange>("all");
  const [selectedId, setSelectedId] = useState<string>();
  const sorted = useMemo(() => sortJobs(jobs), [jobs]);
  const searched = inDateRange(sorted, range, NOW).filter((j) =>
    `${j.id} ${j.title} ${j.meta}`.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <LayoutJobsConsole
      hasJobs={jobs.length > 0}
      jobs={tab === "all" ? searched : searched.filter((j) => tabOf(j.status) === tab)}
      counts={tabCounts(searched)}
      tab={tab}
      onTabChange={setTab}
      query={query}
      onQueryChange={setQuery}
      range={range}
      onRangeChange={setRange}
      selectedId={selectedId}
      onSelect={setSelectedId}
      onCancel={(id) => setJobs((all) => all.map((j) => (j.id === id ? cancelJob(j) : j)))}
      onRerun={() => {}}
      onOpenJob={() => {}}
      knownJobs={new Set()}
      paths={{ conversation: "/", workflows: "/workflows", approvalQueue: "/approval-queue" }}
    />
  );
}

function renderConsole(jobs: Job[] = JOBS) {
  const router = createMemoryRouter(
    [
      { path: "/jobs", element: <Console jobs={jobs} /> },
      { path: "/", element: <p>Chat home</p> },
      { path: "/workflows", element: <p>Workflows page</p> },
      { path: "/approval-queue", element: <p>Approval Queue page</p> },
    ],
    { initialEntries: ["/jobs"] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

const cards = () =>
  within(screen.getByRole("tabpanel", { name: / jobs$/ }))
    .queryAllByRole("button")
    .map((card) => within(card).getByText(/^JOB-/).textContent);

// Behavior: every job shows as a card, the one waiting on you first, then
// running, failed and finished; each says where it is in its own words.
test("lists the jobs, needs attention first, each with its footer", () => {
  renderConsole();

  expect(cards()).toEqual(["JOB-2", "JOB-1", "JOB-3", "JOB-4"]);
  expect(screen.getByRole("button", { name: /Mesh validation/ })).toHaveTextContent(
    "Step 2 of 2 · Checkpoint",
  );
  expect(screen.getByRole("button", { name: /Mesh validation/ })).toHaveTextContent("Waiting 4m");
  expect(screen.getByRole("button", { name: /Thermal solve/ })).toHaveTextContent("~40% (agent-reported)");
  expect(screen.getByRole("button", { name: /Nozzle stress/ })).toHaveTextContent("Failed at step 1 of 2");
  expect(screen.getByRole("button", { name: /Mesh refinement/ })).toHaveTextContent("1 of 1 steps");
});

// Behavior: the tabs show how many jobs each holds, and picking one shows only
// those jobs; Active holds the ones still going, including the one waiting.
test("the status tabs count and filter the jobs", async () => {
  const user = userEvent.setup();
  renderConsole();

  expect(screen.getByRole("tab", { name: "All 4" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tab", { name: "Active 2" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Finished 1" })).toBeInTheDocument();

  await user.click(screen.getByRole("tab", { name: "Active 2" }));
  expect(cards()).toEqual(["JOB-2", "JOB-1"]);
  expect(screen.getByText("Active jobs · All time")).toBeInTheDocument();

  await user.click(screen.getByRole("tab", { name: "Failed 1" }));
  expect(cards()).toEqual(["JOB-3"]);
});

// Behavior: the search matches a job's ID, title or meta line (workflow,
// agent), ignoring case; the tab counts follow it, and it combines with the
// tab. A search that hides everything says so.
test("searching narrows the list and the counts", async () => {
  const user = userEvent.setup();
  renderConsole();
  const search = screen.getByRole("searchbox", { name: "Search jobs" });

  await user.type(search, "mesh");
  expect(cards()).toEqual(["JOB-2", "JOB-4"]);
  expect(screen.getByRole("tab", { name: "All 2" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Active 1" })).toBeInTheDocument();

  await user.click(screen.getByRole("tab", { name: "Finished 1" }));
  expect(cards()).toEqual(["JOB-4"]);

  await user.clear(search);
  await user.type(search, "fea analyst");
  expect(cards()).toEqual([]);
  expect(screen.getByText("No matching jobs.")).toBeInTheDocument();
});

// Behavior: the date range keeps the jobs that started within it, the list
// label names the range, and the tab counts follow it.
test("the date range narrows the list, its label and the counts", async () => {
  const user = userEvent.setup();
  renderConsole();
  const range = screen.getByRole("combobox", { name: "Date range" });

  await user.selectOptions(range, "Last 24 hours");
  expect(cards()).toEqual(["JOB-2", "JOB-1"]);
  expect(screen.getByText("All jobs · Last 24 hours")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "All 2" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Failed 0" })).toBeInTheDocument();

  await user.selectOptions(range, "Last 7 days");
  expect(cards()).toEqual(["JOB-2", "JOB-1", "JOB-3"]);
});

// Behavior: before a job is picked, the detail panel asks for one; picking a
// card, by click or keyboard, marks it current and opens it on the right.
test("picking a job selects it and opens it", async () => {
  const user = userEvent.setup();
  renderConsole();
  const details = screen.getByRole("region", { name: "Job details" });

  expect(details).toHaveTextContent("No job selected");

  await user.click(screen.getByRole("button", { name: /Nozzle stress/ }));
  expect(screen.getByRole("button", { name: /Nozzle stress/ })).toHaveAttribute("aria-current", "true");
  expect(within(details).getByRole("heading", { name: "Nozzle stress" })).toBeInTheDocument();

  screen.getByRole("button", { name: /Thermal solve/ }).focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("button", { name: /Thermal solve/ })).toHaveAttribute("aria-current", "true");
  expect(screen.getByRole("button", { name: /Nozzle stress/ })).not.toHaveAttribute("aria-current");
});

// Behavior: with no jobs at all, the page explains where jobs come from and
// offers the two ways to start one, which open chat and the workflows.
test("with no jobs, the empty page sends you to chat or the workflows", async () => {
  const user = userEvent.setup();
  const router = renderConsole([]);

  expect(screen.getByText("No jobs yet")).toBeInTheDocument();
  expect(screen.queryByRole("tablist")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Browse workflows" }));
  expect(router.state.location.pathname).toBe("/workflows");

  await router.navigate("/jobs");
  await user.click(await screen.findByRole("button", { name: "Start from chat" }));
  expect(router.state.location.pathname).toBe("/");
});
