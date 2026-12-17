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

/* StepIcon: a step's state as an icon, spoken as a word. */
import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { StepIcon, type StepState } from "./StepIcon";

// Behavior: each state has its own icon and is read out as its own word; the icon
// itself is hidden from screen readers, so only the word is heard.
test.each<[StepState, string]>([
  ["done", "Done: "],
  ["running", "Running: "],
  ["paused", "Paused: "],
  ["failed", "Failed: "],
  ["stopped", "Stopped: "],
  ["pending", "Not started: "],
])("%s is read out as %j and its icon is hidden", (state, spoken) => {
  const { container } = render(<StepIcon state={state} />);

  expect(container).toHaveTextContent(spoken, { normalizeWhitespace: false });
  const icon = container.querySelector("svg");
  expect(icon).toHaveAttribute("aria-hidden", "true");
  expect(icon).toHaveAttribute("data-state", state);
});

test("every state draws a different icon, so color is never the only signal", () => {
  const states: StepState[] = ["done", "running", "paused", "failed", "stopped", "pending"];
  const shapes = states.map((state) => {
    const { container, unmount } = render(<StepIcon state={state} />);
    const shape = container
      .querySelector("svg")
      ?.getAttribute("class")
      ?.match(/lucide-[\w-]+/g)
      ?.join(" ");
    unmount();
    return shape;
  });

  expect(new Set(shapes).size).toBe(states.length);
});

test("a label replaces the spoken word but keeps the state's icon", () => {
  const { container } = render(<StepIcon state="stopped" label="Skipped" />);

  expect(container).toHaveTextContent("Skipped: ", { normalizeWhitespace: false });
  expect(container).not.toHaveTextContent("Stopped");
  expect(container.querySelector("svg")).toHaveAttribute("data-state", "stopped");
});
