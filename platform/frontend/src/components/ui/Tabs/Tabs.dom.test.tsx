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

/* Tabs follows the WAI-ARIA tabs pattern: a named tab list, one tab in the Tab
 * order, and arrow, Home and End keys to move between tabs. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { Tabs } from "./Tabs.tsx";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "inputs", label: "Inputs" },
  { id: "history", label: "History" },
];

/** Tabs with the selection held in state, as a page would hold it. */
function Harness({ variant }: { variant?: "underline" | "pill" }) {
  const [selected, setSelected] = useState("overview");
  return (
    <>
      <Tabs
        tabs={TABS}
        selected={selected}
        onChange={setSelected}
        label="Checkpoint details"
        panelId="details-panel"
        variant={variant}
      />
      <div id="details-panel" role="tabpanel">
        {selected} panel
      </div>
    </>
  );
}

const tab = (name: string) => screen.getByRole("tab", { name });

// Behavior: the tab list is named, the selected tab says so, every tab points
// at the panel it controls, and only the selected tab is in the Tab order.
test("names the tab list, marks the selected tab and puts only it in the Tab order", () => {
  render(<Harness />);

  expect(screen.getByRole("tablist", { name: "Checkpoint details" })).toBeInTheDocument();
  expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
  expect(tab("Inputs")).toHaveAttribute("aria-selected", "false");
  for (const name of ["Overview", "Inputs", "History"]) {
    expect(tab(name)).toHaveAttribute("aria-controls", "details-panel");
  }
  expect(tab("Overview")).toHaveAttribute("tabindex", "0");
  expect(tab("Inputs")).toHaveAttribute("tabindex", "-1");
});

// Behavior: clicking a tab selects it and shows its panel, in either variant.
test.each(["underline", "pill"] as const)("clicking a tab selects it (%s)", async (variant) => {
  const user = userEvent.setup();
  render(<Harness variant={variant} />);

  await user.click(tab("History"));

  expect(tab("History")).toHaveAttribute("aria-selected", "true");
  expect(tab("Overview")).toHaveAttribute("aria-selected", "false");
  expect(screen.getByRole("tabpanel")).toHaveTextContent("history panel");
});

// Behavior: from the keyboard, Tab reaches the selected tab, Right and Left
// move to the next and previous tab and wrap at the ends, and Home and End
// jump to the first and last. Each move selects the tab and focuses it.
test("arrow keys wrap around, and Home and End jump to the ends", async () => {
  const user = userEvent.setup();
  render(<Harness />);

  await user.tab();
  expect(tab("Overview")).toHaveFocus();

  const steps: [string, string][] = [
    ["{ArrowRight}", "Inputs"],
    ["{ArrowRight}", "History"],
    ["{ArrowRight}", "Overview"],
    ["{ArrowLeft}", "History"],
    ["{ArrowLeft}", "Inputs"],
    ["{Home}", "Overview"],
    ["{ArrowLeft}", "History"],
    ["{End}", "History"],
    ["{Home}", "Overview"],
    ["{End}", "History"],
  ];
  for (const [key, name] of steps) {
    await user.keyboard(key);
    expect(tab(name), `${key} → ${name}`).toHaveFocus();
    expect(tab(name)).toHaveAttribute("aria-selected", "true");
  }
});

// Behavior: keys other than the arrows, Home and End don't move between tabs.
// Typing and Up/Down report nothing; Enter and Space press the focused tab,
// which only reports the tab that's already selected.
test("other keys don't change the tab", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<Tabs tabs={TABS} selected="inputs" onChange={onChange} label="Details" />);

  tab("Inputs").focus();
  await user.keyboard("a{ArrowDown}{ArrowUp}");
  expect(onChange).not.toHaveBeenCalled();

  await user.keyboard("{Enter} ");
  expect(onChange.mock.calls.map(([id]) => id)).toEqual(["inputs", "inputs"]);
  expect(tab("Inputs")).toHaveFocus();
});

// Behavior: a tab with a count shows it beside the label, and the count is
// part of the tab's name, so a screen reader hears "Active 4". A tab without
// one shows only its label, and a count of 0 still shows.
test("shows a count beside the label when given one", () => {
  render(
    <Tabs
      tabs={[
        { id: "all", label: "All", count: 17 },
        { id: "active", label: "Active", count: 0 },
        { id: "notes", label: "Notes" },
      ]}
      selected="all"
      onChange={() => {}}
      label="Job status"
    />,
  );

  expect(tab("All 17")).toBeInTheDocument();
  expect(tab("Active 0")).toBeInTheDocument();
  expect(tab("Notes")).toHaveTextContent(/^Notes$/);
});

// Behavior: a divider starts a labeled group (Org settings' PLATFORM tabs). The
// label isn't a tab, so the arrow keys skip it, and every tab from the divider
// on is described by the label, so a screen reader hears which group it's in.
test("a divider labels the tabs after it without becoming a tab", async () => {
  const user = userEvent.setup();
  render(
    <Tabs
      tabs={[
        { id: "members", label: "Members" },
        { id: "keys", label: "Signing keys", divider: "Platform" },
        { id: "email", label: "Email" },
      ]}
      selected="members"
      onChange={() => {}}
      label="Org settings"
    />,
  );

  expect(screen.getAllByRole("tab")).toHaveLength(3);
  expect(screen.getByText("Platform")).toBeInTheDocument();
  expect(tab("Members")).not.toHaveAccessibleDescription();
  expect(tab("Signing keys")).toHaveAccessibleDescription("Platform");
  expect(tab("Email")).toHaveAccessibleDescription("Platform");

  await user.tab();
  await user.keyboard("{ArrowRight}");
  expect(tab("Signing keys")).toHaveFocus();
});
