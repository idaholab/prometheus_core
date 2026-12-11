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

/* SegmentedChoice is a radio group: a named group, one radio per option, the
 * selected one checked, and the arrow keys moving the selection. How the
 * selected option looks is in SegmentedChoice.browser.test.tsx. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { SegmentedChoice, type SegmentedChoiceVariant } from "./SegmentedChoice.tsx";

const PRESETS = [
  { value: "prometheus", label: "Prometheus (default)", swatches: ["#4f46e5", "#0ea5e9", "#1e1b4b"] },
  { value: "graphite", label: "Graphite", swatches: ["#64748b", "#94a3b8", "#1e293b"] },
  { value: "custom", label: "Custom…" },
];

/** SegmentedChoice with its selection held in state, as a page would hold it. */
function Harness({ variant }: { variant?: SegmentedChoiceVariant }) {
  const [value, setValue] = useState("prometheus");
  return (
    <SegmentedChoice options={PRESETS} value={value} onChange={setValue} label="Preset" variant={variant} />
  );
}

const radio = (name: string) => screen.getByRole("radio", { name });
const checked = () =>
  screen
    .getAllByRole("radio")
    .filter((r) => (r as HTMLInputElement).checked)
    .map((r) => r.getAttribute("value"));

// Behavior: the options sit in a named radio group, one radio per option in
// order, named by its label alone, and exactly the selected one is checked.
test("shows one radio per option in a named radio group, with only the selected one checked", () => {
  render(<SegmentedChoice options={PRESETS} value="graphite" onChange={() => {}} label="Preset" />);

  const group = screen.getByRole("radiogroup", { name: "Preset" });
  expect(
    within(group)
      .getAllByRole("radio")
      .map((r) => r.getAttribute("value")),
  ).toEqual(["prometheus", "graphite", "custom"]);
  expect(radio("Graphite")).toBeChecked();
  expect(checked()).toEqual(["graphite"]);
});

// Behavior: the color dots are hidden from screen readers, drawn one per color
// in order; an option without swatches gets no dots.
test("draws one hidden dot per swatch color, and none for an option without swatches", () => {
  render(<SegmentedChoice options={PRESETS} value="prometheus" onChange={() => {}} label="Preset" />);

  const groups = screen.getAllByTestId("swatches");
  expect(groups).toHaveLength(2);
  for (const dots of groups) expect(dots).toHaveAttribute("aria-hidden", "true");
  expect(Array.from(groups[0].children).map((dot) => (dot as HTMLElement).style.backgroundColor)).toEqual([
    "rgb(79, 70, 229)",
    "rgb(14, 165, 233)",
    "rgb(30, 27, 75)",
  ]);
  expect(radio("Custom…").closest("label")?.querySelector("[data-testid=swatches]")).toBeNull();
});

test("an empty swatch list draws no dots", () => {
  render(
    <SegmentedChoice
      options={[{ value: "a", label: "Plain", swatches: [] }]}
      value="a"
      onChange={() => {}}
      label="Preset"
    />,
  );
  expect(screen.queryByTestId("swatches")).toBeNull();
});

// Behavior: clicking an option reports its value, and the selection follows.
test("clicking an option reports its value and selects it", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const { rerender } = render(
    <SegmentedChoice options={PRESETS} value="prometheus" onChange={onChange} label="Preset" />,
  );
  await user.click(screen.getByText("Graphite"));
  expect(onChange).toHaveBeenCalledWith("graphite");

  rerender(<Harness />);
  await user.click(screen.getByText("Custom…"));
  expect(checked()).toEqual(["custom"]);
});

for (const variant of ["chips", "segmented"] as const) {
  // Behavior: Tab reaches only the selected option, and the arrow keys move
  // the selection, wrapping at the ends, as a radio group does.
  test(`Tab lands on the selected option and the arrow keys move the selection (${variant})`, async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Before</button>
        <Harness variant={variant} />
      </>,
    );

    await user.click(screen.getByRole("button", { name: "Before" }));
    await user.tab();
    expect(radio("Prometheus (default)")).toHaveFocus();

    await user.keyboard("{ArrowRight}");
    expect(radio("Graphite")).toHaveFocus();
    expect(checked()).toEqual(["graphite"]);

    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(checked()).toEqual(["prometheus"]);

    await user.keyboard("{ArrowLeft}");
    expect(checked()).toEqual(["custom"]);
  });
}

// Behavior: a disabled option is shown and named but can't be picked by
// click, and the arrow keys skip over it.
test("a disabled option can't be picked, and the arrow keys skip it", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <SegmentedChoice
      options={[PRESETS[0], { ...PRESETS[2], disabled: true }, PRESETS[1]]}
      value="prometheus"
      onChange={onChange}
      label="Preset"
    />,
  );

  expect(radio("Custom…")).toBeDisabled();
  await user.click(screen.getByText("Custom…"));
  expect(onChange).not.toHaveBeenCalled();

  radio("Prometheus (default)").focus();
  await user.keyboard("{ArrowRight}");
  expect(onChange).toHaveBeenLastCalledWith("graphite");
});

// Behavior: two groups on one page keep separate selections.
test("two groups on a page don't share a selection", async () => {
  const user = userEvent.setup();
  render(
    <>
      <Harness />
      <Harness variant="segmented" />
    </>,
  );
  const [first, second] = screen.getAllByRole("radiogroup");
  await user.click(within(second).getByText("Graphite"));
  expect(within(first).getByRole("radio", { name: "Prometheus (default)" })).toBeChecked();
  expect(within(second).getByRole("radio", { name: "Graphite" })).toBeChecked();
});
