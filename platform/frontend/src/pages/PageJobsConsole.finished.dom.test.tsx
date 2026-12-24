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

/* The Jobs Console's finished and failed jobs as a user meets them (Figma
 * J.2, J.3, J.6, J.7): the tabs they open on, Provenance and Artifacts, the
 * Details and View error popovers, Re-run, Export record, and following a
 * link to another job. Through the page, since Re-run and links change it. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PageJobsConsole } from "./PageJobsConsole.tsx";

function renderPage() {
  render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <PageJobsConsole /> }])} />);
}

const details = () => within(screen.getByRole("region", { name: "Job details" }));
const open = async (user: ReturnType<typeof userEvent.setup>, title: RegExp) =>
  user.click(screen.getByRole("button", { name: title }));

let created: Blob[] = [];
let downloads: string[] = [];

beforeEach(() => {
  created = [];
  downloads = [];
  // jsdom has no object URLs or downloads; record what would be saved.
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: (blob: Blob) => {
      created.push(blob);
      return "blob:job";
    },
    revokeObjectURL: () => {},
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Behavior: a finished job opens on Provenance, showing its inputs as they
// were, the version of each step, and the event log with who did what.
test("a finished job opens on its Provenance", async () => {
  const user = userEvent.setup();
  renderPage();
  await open(user, /Mesh Refinement Pipeline/);

  expect(details().getByRole("tab", { name: "Provenance" })).toHaveAttribute("aria-selected", "true");
  expect(details().getByRole("tab", { name: "Artifacts 3" })).toBeInTheDocument();
  expect(details().getByRole("tabpanel", { name: "Provenance" })).toBeInTheDocument();
  const inputs = details().getByRole("region", { name: "Inputs" });
  expect(inputs).toHaveTextContent("max_cells50,000");
  expect(inputs).toHaveTextContent("sha256 3f9a…c21e · from JOB-3874");
  expect(details().getByRole("region", { name: "Versions" })).toHaveTextContent(
    "step 2Mesh Generator v1.8img 7d30…b19f",
  );
  const log = details().getByRole("region", { name: "Event log" });
  expect(within(log).getAllByRole("listitem")).toHaveLength(6);
  expect(within(log).getAllByRole("listitem")[4]).toHaveTextContent("Person: M. Ortiz approved CKP-8841");
  expect(within(log).getAllByRole("listitem")[1]).toHaveTextContent(
    "Agent: Geometry Validator v1.1 produced",
  );
});

// Behavior: a failed job's Artifacts tab shows each output with what it was
// made from, a failed step's partial output marked as failed, and that no
// later job used them; a running job opens on Steps with no record tabs.
test("Artifacts shows each output's lineage", async () => {
  const user = userEvent.setup();
  renderPage();
  await open(user, /Structural FEA/);
  await user.click(details().getByRole("tab", { name: "Artifacts 2" }));

  const partial = details().getByRole("listitem", { name: "load_case_partial.log" });
  expect(partial).toHaveTextContent("Step 2 · partial (failed)");
  expect(partial).toHaveTextContent("Made fromStep 2 · FEA Solver v2.2");
  expect(partial).toHaveTextContent("weld_mesh.vtkfrom JOB-4019");
  // Each arrow between nodes reads as "from".
  expect(within(partial).getAllByRole("img", { name: "from" })).toHaveLength(2);
  // JOB-4019 isn't on the page, so it's plain text, not a link.
  expect(within(partial).queryByRole("button", { name: /JOB-4019/ })).not.toBeInTheDocument();
  expect(details().getByText("No later jobs used these outputs.")).toBeInTheDocument();

  await open(user, /Comprehensive Material Analysis/);
  expect(details().queryByRole("tab", { name: "Provenance" })).not.toBeInTheDocument();
  expect(details().getByRole("tab", { name: "Steps" })).toHaveAttribute("aria-selected", "true");
});

// Behavior: a link to a job on the page opens that job, even when filters
// would hide it: here JOB-3874 is older than the default 7 days.
test("a link to another job opens it, clearing filters that hide it", async () => {
  const user = userEvent.setup();
  renderPage();
  await open(user, /Mesh Refinement Pipeline/);

  await user.click(details().getByRole("button", { name: "JOB-3874" }));

  // The link went with the old panel, so focus moves to the new job's heading.
  expect(details().getByRole("heading", { name: "Reactor Assembly QA" })).toHaveFocus();
  expect(screen.getByRole("combobox", { name: "Date range" })).toHaveDisplayValue("All time");
  expect(screen.getByRole("button", { name: /Reactor Assembly QA/ })).toHaveAttribute("aria-current", "true");

  // Used by: the older job links forward to the one that used its outputs.
  await user.click(details().getByRole("tab", { name: "Artifacts 2" }));
  await user.click(details().getByRole("button", { name: "JOB-4028" }));
  expect(details().getByRole("heading", { name: "Mesh Refinement Pipeline" })).toHaveFocus();
});

// Behavior: a paused job's Details and a failed job's View error open the
// explanation in place, without leaving the job.
test("Details and View error explain in place", async () => {
  const user = userEvent.setup();
  renderPage();

  await user.click(details().getByRole("button", { name: "Details" }));
  const why = screen.getByRole("dialog", { name: "Paused · waiting on a review" });
  expect(why).toHaveTextContent("aspect ratio (3.2) is above the 3.0 threshold");
  expect(within(why).getByRole("definition", { name: "Assigned to" })).toHaveTextContent(
    "Reviewers · MARVEL",
  );

  await open(user, /Structural FEA/);
  await user.click(details().getByRole("button", { name: "View error" }));
  const error = screen.getByRole("dialog", { name: "Failed · Load case solve" });
  expect(error).toHaveTextContent("ERROR · reported by FEA Solver v2.2");
  expect(error).toHaveTextContent("Solver diverged at load step 14/20");
  expect(details().getByRole("heading", { name: "Structural FEA · RPV Nozzle" })).toBeInTheDocument();
  // An ended job's header says how long it ran, not how long ago (Figma J.3).
  expect(details().getByRole("definition", { name: "Duration" })).toHaveTextContent("14m 51s");
});

// Behavior: Re-run adds a queued job with the same title and inputs, opens
// it, and the counts follow; the failed job it came from stays as it was.
test("Re-run adds a queued run and opens it", async () => {
  const user = userEvent.setup();
  renderPage();
  await user.click(screen.getByRole("tab", { name: "Failed 1" }));
  await open(user, /Structural FEA/);

  expect(details().queryByRole("button", { name: "Cancel job" })).not.toBeInTheDocument();
  await user.click(details().getByRole("button", { name: "Re-run" }));

  expect(screen.getByRole("tab", { name: "All 8" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tab", { name: "Active 6" })).toBeInTheDocument();
  expect(details().getByText("JOB-4034")).toBeInTheDocument();
  // Re-run went with the old panel, so focus moves to the new run's heading.
  expect(details().getByRole("heading", { name: "Structural FEA · RPV Nozzle" })).toHaveFocus();
  expect(details().getByRole("status")).toHaveTextContent("Queued · 0m");
  expect(details().getByRole("definition", { name: "Started" })).toHaveTextContent("Just now");
  expect(details().getByRole("button", { name: "Cancel job" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^JOB-4027/ })).toHaveTextContent("Failed at step 2 of 3");
  expect(screen.getByRole("button", { name: /^JOB-4034/ })).toHaveTextContent(
    "STRESS-QUAL-WELD · re-run of JOB-4027",
  );
  // A queued run has no duration of its own yet, not the old run's: its time is how long it's been queued.
  expect(details().queryByRole("definition", { name: "Duration" })).not.toBeInTheDocument();
  expect(details().getByRole("definition", { name: "Queued" })).toHaveTextContent("0m");
});

// Behavior: Export record saves the job's record as JSON named after it.
test("Export record downloads the record as JSON", async () => {
  const user = userEvent.setup();
  renderPage();
  await open(user, /Mesh Refinement Pipeline/);

  await user.click(details().getByRole("button", { name: "Export record" }));

  expect(downloads).toEqual(["JOB-4028.json"]);
  expect(created[0].type).toBe("application/json");
  // jsdom's Blob has no text(), so read it as a browser would.
  const text = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(created[0]);
  });
  const record = JSON.parse(text);
  expect(record).toMatchObject({ id: "JOB-4028", status: "finished", usedBy: ["JOB-4029"] });
  expect(record.events).toHaveLength(6);
});
