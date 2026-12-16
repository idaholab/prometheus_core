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

/* The one-line status under a selected item's detail header (Figma J, K): one
 * story per tone with the Jobs Console's icon for it, plus trailing content,
 * an action, and text too long for the line. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { CircleCheck, CircleX, LoaderCircle, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { StatusStrip } from "./StatusStrip";

const meta = {
  title: "UI/StatusStrip",
  component: StatusStrip,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: {
    tone: "neutral",
    text: "Running step 3 of 5: Thermal solver",
    icon: <LoaderCircle size={16} className="text-primary-ink motion-safe:animate-spin" />,
  },
  argTypes: {
    icon: { control: false },
    trailing: { control: false },
    action: { control: false },
  },
  decorators: [
    (Story) => (
      <div className="max-w-2xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof StatusStrip>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Running, or nothing to review: the plain strip with a spinner. */
export const Neutral: Story = {};

/** Finished or approved. */
export const Success: Story = {
  args: {
    tone: "success",
    text: "Completed in 12m 40s",
    icon: <CircleCheck size={16} className="text-success-ink" />,
  },
};

/** Needs input or waiting on a review, with the action that resolves it at the end. */
export const WarningWithAction: Story = {
  args: {
    tone: "warning",
    text: "Waiting on a review of the mesh quality report",
    icon: <ShieldAlert size={16} className="text-warning-ink" />,
    action: <Button label="Review in Approval Queue" size="sm" outline />,
  },
};

/** Failed. */
export const Failed: Story = {
  args: {
    tone: "error",
    text: "Failed at step 4 of 5: Corrosion model",
    icon: <CircleX size={16} className="text-error-ink" />,
  },
};

/** Trailing content after the text, such as a step count or a Details link. */
export const WithTrailing: Story = {
  args: {
    trailing: <span className="font-mono text-[11px] text-content-muted">3 / 5</span>,
  },
};

/** Text too long for the line is cut off with an ellipsis, so the action stays in view. */
export const LongText: Story = {
  args: {
    tone: "warning",
    text: "Waiting on a review of the thermal hydraulics steady-state results for run 0042 before the corrosion model can start",
    icon: <ShieldAlert size={16} className="text-warning-ink" />,
    action: <Button label="Review in Approval Queue" size="sm" outline />,
  },
  decorators: [
    (Story) => (
      <div className="w-120">
        <Story />
      </div>
    ),
  ],
};
