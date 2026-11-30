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

/* The example for component tests: render into jsdom, find elements by role and
 * accessible name, and act through user-event the way a person would. How the
 * selected chip looks is a visual check for the browser, not this file. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { FilterChips } from "./FilterChips.tsx";

const CHIPS = [
  { id: "all", label: "All" },
  { id: "csv", label: "CSV" },
  { id: "pdf", label: "PDF" },
];

/** FilterChips with its selection held in state, as a page would hold it. */
function Harness() {
  const [selected, setSelected] = useState("all");
  return <FilterChips chips={CHIPS} selected={selected} label="File type" onSelect={setSelected} />;
}

/** The labels of the pressed chips. */
const pressed = () =>
  within(screen.getByRole("group", { name: "File type" }))
    .getAllByRole("button", { pressed: true })
    .map((b) => b.textContent);

// Behavior: the chips sit in a named group, one button per chip in order, and
// exactly the selected chip is pressed.
test("shows one button per chip in a named group, with only the selected one pressed", () => {
  render(<FilterChips chips={CHIPS} selected="csv" label="File type" />);

  const group = screen.getByRole("group", { name: "File type" });
  expect(
    within(group)
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["All", "CSV", "PDF"]);
  expect(pressed()).toEqual(["CSV"]);
});

test("clicking a chip presses it and releases the one before", async () => {
  const user = userEvent.setup();
  render(<Harness />);

  expect(pressed()).toEqual(["All"]);
  await user.click(screen.getByRole("button", { name: "CSV" }));
  expect(pressed()).toEqual(["CSV"]);
  await user.click(screen.getByRole("button", { name: "PDF" }));
  expect(pressed()).toEqual(["PDF"]);
});

// Behavior: a click reports the chip's id; without onSelect, clicking is safe
// and changes nothing.
test("reports the clicked chip's id, and does nothing without onSelect", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  const { rerender } = render(
    <FilterChips chips={CHIPS} selected="all" label="File type" onSelect={onSelect} />,
  );

  for (const name of ["All", "CSV", "PDF"]) await user.click(screen.getByRole("button", { name }));
  expect(onSelect.mock.calls.map(([id]) => id)).toEqual(["all", "csv", "pdf"]);

  rerender(<FilterChips chips={CHIPS} selected="all" label="File type" />);
  await user.click(screen.getByRole("button", { name: "PDF" }));
  expect(pressed()).toEqual(["All"]);
});
