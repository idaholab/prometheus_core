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

/* MenuButton as the chat composer's add button (Figma B′.11): Attach files,
 * then the workflows under "Use a workflow", open, while they load and when
 * they can't be listed. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Paperclip, Plus, Workflow } from "lucide-react";
import { fn, userEvent, within } from "storybook/test";
import { MenuButton, type MenuEntry } from "./Menu";

const workflows = (status?: string): MenuEntry[] => [
  { label: "Attach files", icon: <Paperclip />, onSelect: fn() },
  { kind: "divider" },
  {
    kind: "group",
    label: "Use a workflow",
    icon: <Workflow className="text-accent" />,
    hint: <kbd className="kbd kbd-xs">/workflow</kbd>,
    status,
    items: status
      ? []
      : [
          { label: "Comprehensive Material Analysis", hint: "v1.2.0", onSelect: fn() },
          { label: "Shielding Design Optimization", hint: "v2.1", onSelect: fn() },
          { label: "Fuel Assembly QA Pipeline", hint: "v1.0", onSelect: fn() },
          { label: "Browse all workflows…", onSelect: fn() },
        ],
  },
];

const meta = {
  title: "UI/Menu",
  component: MenuButton,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { ariaLabel: "Add", icon: <Plus />, variant: "ghost", size: "sm", entries: workflows() },
} satisfies Meta<typeof MenuButton>;

export default meta;
type Story = StoryObj<typeof meta>;

const open: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole("button", { name: "Add" }));
};

/** Closed: the plus button only. */
export const Closed: Story = {};

/** Open, with three workflows and Browse all (B′.11). */
export const Open: Story = { play: open };

/** Open while the workflows load: Attach files works meanwhile. */
export const Loading: Story = { args: { entries: workflows("Loading workflows...") }, play: open };

/** Open when the workflows can't be listed: it says so, and Attach files still works. */
export const Unavailable: Story = {
  args: { entries: workflows("The workflows can't be listed right now.") },
  play: open,
};
