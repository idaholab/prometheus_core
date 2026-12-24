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

/* The small native select, as the Jobs Console's date range uses it, with and
 * without its icon. The choice lives in the story's args, so picking an
 * option and the Controls panel stay in step. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Calendar } from "lucide-react";
import { useArgs } from "storybook/preview-api";
import { Select } from "./Select";

const DATE_RANGES = [
  { value: "day", label: "Last 24 hours" },
  { value: "week", label: "Last 7 days" },
  { value: "month", label: "Last 30 days" },
  { value: "all", label: "All time" },
];

const meta = {
  title: "UI/Select",
  component: Select,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { options: DATE_RANGES, value: "week", label: "Date range", onChange: () => {} },
  argTypes: {
    value: { control: "select", options: DATE_RANGES.map((range) => range.value) },
    icon: { control: false },
  },
  render: function Render(args) {
    const [, updateArgs] = useArgs();
    return <Select {...args} onChange={(value) => updateArgs({ value })} />;
  },
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The chosen option and DaisyUI's chevron. Its name comes from `label`, since the control shows only the choice. */
export const Default: Story = {};

/** A decorative icon before the choice, as the Jobs Console's date range shows it (Figma J.1). */
export const WithIcon: Story = { args: { icon: <Calendar size={14} /> } };
