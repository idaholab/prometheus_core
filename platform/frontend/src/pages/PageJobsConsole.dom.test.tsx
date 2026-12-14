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

/* PageJobsConsole: the page's own wiring (the placeholder jobs, the first one
 * open, the search fields and counts). LayoutJobsConsole.dom.test.tsx covers
 * the list's behavior. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test } from "vitest";
import { PageJobsConsole } from "./PageJobsConsole.tsx";

function renderPage(element = <PageJobsConsole />) {
  render(<RouterProvider router={createMemoryRouter([{ path: "/", element }])} />);
}

// Behavior: the page lists the last 7 days of placeholder jobs (Figma J.1 and
// J.8) and opens the first in list order, the one waiting on you.
test("lists the placeholder jobs and opens the first", () => {
  renderPage();

  expect(screen.getByRole("combobox", { name: "Date range" })).toHaveDisplayValue("Last 7 days");
  expect(screen.getByRole("tab", { name: "All 7" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Active 5" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Fuel Assembly Mesh Validation/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  expect(
    within(screen.getByRole("region", { name: "Job details" })).getByRole("heading", {
      name: "Fuel Assembly Mesh Validation",
    }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Compare SS316/ })).toHaveTextContent("3 steps so far · No plan");
});

// Behavior: the search reads the meta line too, so a workflow ID finds its
// jobs, and the tab counts follow the search.
test("searching by workflow finds its jobs and updates the counts", async () => {
  const user = userEvent.setup();
  renderPage();

  await user.type(screen.getByRole("searchbox", { name: "Search jobs" }), "th-coupled");

  expect(screen.getByRole("tab", { name: "All 2" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Failed 0" })).toBeInTheDocument();
});

// Behavior: widening the range brings in the older placeholder jobs.
test("older jobs show with a wider range", async () => {
  const user = userEvent.setup();
  renderPage();

  await user.selectOptions(screen.getByRole("combobox", { name: "Date range" }), "Last 30 days");
  expect(screen.getByRole("tab", { name: "All 8" })).toBeInTheDocument();
  await user.selectOptions(screen.getByRole("combobox", { name: "Date range" }), "All time");
  expect(screen.getByRole("tab", { name: "All 9" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Reactor Assembly QA/ })).toBeInTheDocument();
});

// Behavior: a status tab shows only that tab's jobs from the page's list.
test("a status tab shows only its jobs", async () => {
  const user = userEvent.setup();
  renderPage();

  await user.click(screen.getByRole("tab", { name: "Failed 1" }));

  const cards = within(screen.getByRole("tabpanel", { name: / jobs$/ })).getAllByRole("button");
  expect(cards).toHaveLength(1);
  expect(cards[0]).toHaveTextContent("Structural FEA · RPV Nozzle");
});

// Behavior: every placeholder job opens with its own detail, and canceling
// one from the page marks it canceled in the list.
test("each placeholder job opens its detail, and canceling works on them", async () => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
  const user = userEvent.setup();
  renderPage();
  await user.selectOptions(screen.getByRole("combobox", { name: "Date range" }), "All time");
  const details = () => within(screen.getByRole("region", { name: "Job details" }));

  for (const card of within(screen.getByRole("tabpanel", { name: / jobs$/ })).getAllByRole("button")) {
    await user.click(card);
    expect(details().getByRole("status")).not.toBeEmptyDOMElement();
    // Steps is a tab when the job has others, and a heading when it's the only one.
    expect(details().getByText("Steps", { selector: "h3, [role=tab]" })).toBeInTheDocument();
  }

  await user.click(screen.getByRole("button", { name: /Coolant Loop CFD Sweep/ }));
  await user.click(details().getByRole("button", { name: "Cancel job" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel job" }));
  expect(screen.getByRole("button", { name: /Coolant Loop CFD Sweep/ })).toHaveTextContent(
    "Canceled at step 1 of 4",
  );
});

// Behavior: with no jobs, the page shows the empty page instead of a list.
test("shows the empty page when there are no jobs", () => {
  renderPage(<PageJobsConsole jobs={[]} />);

  expect(screen.getByText("No jobs yet")).toBeInTheDocument();
});
