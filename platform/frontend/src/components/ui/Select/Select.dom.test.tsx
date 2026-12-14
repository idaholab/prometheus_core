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

/* Select: a named native select that reports the option picked. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test } from "vitest";
import { Select } from "./Select.tsx";

const RANGES = [
  { value: "day", label: "Last 24 hours" },
  { value: "week", label: "Last 7 days" },
  { value: "all", label: "All time" },
] as const;

/** Select with its value held in state, as a page would hold it. */
function Harness() {
  const [value, setValue] = useState<(typeof RANGES)[number]["value"]>("week");
  return (
    <>
      <Select label="Date range" options={RANGES} value={value} onChange={setValue} />
      <p>Picked {value}</p>
    </>
  );
}

// Behavior: the select is named, shows the chosen option, lists every option,
// and picking one reports it. (Arrow keys change a native select only in a
// real browser, and no test in this change presses them.)
test("shows the chosen option and reports a new pick", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  const select = screen.getByRole("combobox", { name: "Date range" });

  expect(select).toHaveDisplayValue("Last 7 days");
  expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
    "Last 24 hours",
    "Last 7 days",
    "All time",
  ]);

  await user.selectOptions(select, "All time");
  expect(select).toHaveDisplayValue("All time");
  expect(screen.getByText("Picked all")).toBeInTheDocument();
});

// Behavior: an icon is decorative, so it never changes the select's name.
test("an icon doesn't change the name", () => {
  render(
    <Select
      label="Date range"
      options={RANGES}
      value="week"
      onChange={() => {}}
      icon={<svg role="img" aria-label="Calendar" />}
    />,
  );

  // A role query skips aria-hidden content, so this fails if the icon stops being hidden.
  expect(screen.queryByRole("img", { name: "Calendar" })).not.toBeInTheDocument();
  expect(screen.getByRole("img", { name: "Calendar", hidden: true })).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Date range" })).toBeInTheDocument();
});
