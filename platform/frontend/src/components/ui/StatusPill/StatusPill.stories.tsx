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

/* The small status label with a colored dot: one story per tone, with the
 * words the screens use for it, and every tone side by side. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { StatusPill, type StatusPillTone } from "./StatusPill";

const meta = {
  title: "UI/StatusPill",
  component: StatusPill,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { label: "online", tone: "success" },
} satisfies Meta<typeof StatusPill>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Healthy or live: online, connected, active (Figma C.1, G.1, F.1). */
export const Success: Story = {};

/** Informational, nothing to act on: invited (F.1). */
export const Info: Story = { args: { label: "invited", tone: "info" } };

/** Work under way: syncing (G.1). */
export const Progress: Story = { args: { label: "syncing", tone: "progress" } };

/** Needs attention soon. */
export const Warning: Story = { args: { label: "needs input", tone: "warning" } };

/** Failed, blocked or urgent: disconnected, suspended (G.1, F.1, E.1). */
export const Failed: Story = { args: { label: "disconnected", tone: "error" } };

/** Inactive or default: offline, standard (C.1, E.1). */
export const Neutral: Story = { args: { label: "offline", tone: "neutral" } };

const EVERY_TONE: [StatusPillTone, string][] = [
  ["success", "active"],
  ["info", "invited"],
  ["progress", "syncing"],
  ["warning", "needs input"],
  ["error", "failed"],
  ["neutral", "inactive"],
];

/** Every tone in one row, to compare them. The label carries the meaning, so color is never the only signal. */
export const EveryTone: Story = {
  render: () => (
    <div className="flex flex-wrap gap-2">
      {EVERY_TONE.map(([tone, label]) => (
        <StatusPill key={tone} tone={tone} label={label} />
      ))}
    </div>
  ),
};
