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

/* The selectable card in a list and detail page's list column (Figma ListCard,
 * J.1, K.1): each tone, selected, the optional parts, and text too long for
 * the card. Clicking a card selects it, through the story's args. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { FileText } from "lucide-react";
import { useArgs } from "storybook/preview-api";
import { ListCard } from "./ListCard";

const meta = {
  title: "UI/ListCard",
  component: ListCard,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: {
    itemId: "JOB-4029",
    title: "Steady-state thermal hydraulics for core run 0042",
    meta: "Thermal Analysis · Thermal Hydraulics Analyst",
    status: { label: "running", tone: "progress" },
    onSelect: () => {},
  },
  argTypes: { icon: { control: false }, meta: { control: "text" }, children: { control: false } },
  render: function Render(args) {
    const [, updateArgs] = useArgs();
    return <ListCard {...args} onSelect={() => updateArgs({ selected: true })} />;
  },
  decorators: [
    (Story) => (
      <div className="max-w-md">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ListCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Nothing to act on: the plain card. Hover brightens its border; click to select it. */
export const Neutral: Story = {};

/** The card shown in the detail panel: a primary border and tint, and `aria-current`. */
export const Selected: Story = { args: { selected: true } };

/** Needs attention, such as a job waiting on your input (J.1). */
export const Warning: Story = {
  args: { tone: "warning", status: { label: "needs input", tone: "warning" } },
};

/** Failed (J.1). */
export const Failed: Story = {
  args: { tone: "error", status: { label: "failed", tone: "error" } },
};

/** Selected wins over the tone, so a selected failed card still looks selected. */
export const SelectedOverTone: Story = {
  args: { tone: "error", selected: true, status: { label: "failed", tone: "error" } },
};

/** Just a title: the top row's ID, status and the meta line show only when given. */
export const TitleOnly: Story = {
  args: { itemId: undefined, status: undefined, meta: undefined },
};

/** A decorative icon before the ID, such as an artifact's file type (K.1). */
export const WithIcon: Story = {
  args: {
    icon: <FileText size={16} />,
    itemId: "ART-118",
    title: "mesh_quality_report.json",
    meta: "Mesh Quality Checker · 18 KB",
    status: undefined,
  },
};

/** Extra content under the meta line that differs per page, such as a job's footer. */
export const WithContent: Story = {
  args: {
    children: (
      <span className="flex w-full min-w-0 items-center justify-between gap-2">
        <span className="truncate font-mono text-[11px] uppercase text-content-muted">Step 3 of 5</span>
        <span className="shrink-0 font-mono text-[11px] text-content-muted">18m 04s</span>
      </span>
    ),
  },
};

/** A long title wraps and a long ID is cut off, so neither pushes the status out of the card. */
export const LongText: Story = {
  args: {
    itemId: "JOB-4029-reactor-core-thermal-hydraulics-steady-state-run-0042",
    title:
      "Steady-state thermal hydraulics for reactor core run 0042, with the corrosion model and a radiation transport pass",
  },
  decorators: [
    (Story) => (
      <div className="w-80">
        <Story />
      </div>
    ),
  ],
};
