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

import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { DetailsPopover } from "./DetailsPopover";

/* The popover opens under its link and right-aligned to it, so the link sits
 * at the right of a box wide enough to show it. */
const meta = {
  title: "UI/DetailsPopover",
  component: DetailsPopover,
  // Its link and labels pass contrast now that they use the -text and gray levels (PPLT-602)
  parameters: { a11y: { test: "error" } },
  decorators: [
    (Story) => (
      <div className="flex min-h-64 w-[26rem] justify-end">
        <Story />
      </div>
    ),
  ],
  args: {
    label: "Details",
    content: {
      kind: "info",
      title: "Paused · waiting on a review",
      body: "Mesh Quality Checker raised checkpoint CKP-8841: the aspect ratio (3.2) is above the 3.0 threshold.",
      rows: [
        { label: "Checkpoint", value: "CKP-8841" },
        { label: "Assigned to", value: "Reviewers · MARVEL" },
        { label: "Waiting", value: "4m" },
      ],
    },
  },
} satisfies Meta<typeof DetailsPopover>;

export default meta;
type Story = StoryObj<typeof meta>;

const open: Story["play"] = async ({ canvasElement, args }) => {
  await userEvent.click(within(canvasElement).getByRole("button", { name: args.label }));
};

/** The link at rest. */
export const Closed: Story = {};

/** A body and up to three label and value rows, e.g. why a job is paused. */
export const Info: Story = { play: open };

/** Who reported it and the error in a monospace block, e.g. why a job failed. */
export const Error: Story = {
  args: {
    label: "View error",
    content: {
      kind: "error",
      title: "Failed · Load case solve",
      source: "ERROR · reported by FEA Solver v2.2",
      message: "Solver diverged at load step 14/20. Residual 4.1e+3 exceeded the 1.0e+2 limit.",
    },
  },
  play: open,
};
