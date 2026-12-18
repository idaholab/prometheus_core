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

/* A step's state as an icon, as the Jobs Console's Steps tab lists them: one story per
 * state, and every state side by side with the words a screen reader hears. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { StepIcon, type StepState } from "./StepIcon";

const meta = {
  title: "UI/StepIcon",
  component: StepIcon,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { state: "done" },
} satisfies Meta<typeof StepIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Finished (Figma J.1). */
export const Done: Story = {};

/** The system is doing it now; the icon spins unless the user asked for reduced motion. */
export const Running: Story = { args: { state: "running" } };

/** Waiting on the user. */
export const Paused: Story = { args: { state: "paused" } };

export const Failed: Story = { args: { state: "failed" } };

/** Was running or paused when someone canceled the work. */
export const Stopped: Story = { args: { state: "stopped" } };

/** Not started: a dashed circle, so it reads as "not here yet", not as something to tick off. */
export const NotStarted: Story = { args: { state: "pending" } };

/** A screen that names a state its own way keeps the icon and changes the spoken word. */
export const OwnLabel: Story = { args: { state: "stopped", label: "Skipped" } };

const EVERY_STATE: [StepState, string][] = [
  ["done", "Mesh the bracket"],
  ["running", "Run the thermal analysis"],
  ["paused", "Choose the material"],
  ["failed", "Convert to PNG"],
  ["stopped", "Render the preview"],
  ["pending", "Write the report"],
];

/** Every state in a list, as the Steps tab shows them. */
export const EveryState: Story = {
  render: () => (
    <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
      {EVERY_STATE.map(([state, label]) => (
        <li key={state} className="flex items-center gap-2">
          <StepIcon state={state} />
          {label}
        </li>
      ))}
    </ul>
  ),
};
