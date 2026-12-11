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

/* Tabs in each variant, with counts and with a divider (PPLT-614). The
 * selection is held in the story, so clicking and the arrow keys work. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Tabs, type Tab } from "./Tabs";

/** Tabs with the selection held in state, as a page holds it. */
function Stateful({ tabs, variant, label }: { tabs: Tab[]; variant?: "underline" | "pill"; label: string }) {
  const [selected, setSelected] = useState(tabs[0].id);
  return (
    <>
      <Tabs
        tabs={tabs}
        selected={selected}
        onChange={setSelected}
        label={label}
        variant={variant}
        panelId="panel"
      />
      <div
        id="panel"
        role="tabpanel"
        aria-label={tabs.find((t) => t.id === selected)?.label}
        className="p-4 text-sm"
      >
        {selected}
      </div>
    </>
  );
}

const meta = {
  title: "UI/Tabs",
  component: Stateful,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
} satisfies Meta<typeof Stateful>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Underline: Story = {
  args: {
    label: "Checkpoint details",
    tabs: [
      { id: "overview", label: "Overview" },
      { id: "inputs", label: "Inputs" },
      { id: "history", label: "History" },
    ],
  },
};

export const Pill: Story = { args: { ...Underline.args, variant: "pill" } };

/** A count beside each label (Figma J.1). */
export const WithCounts: Story = {
  args: {
    label: "Job status",
    tabs: [
      { id: "all", label: "All", count: 17 },
      { id: "active", label: "Active", count: 4 },
      { id: "failed", label: "Failed", count: 1 },
    ],
  },
};

/** A divider before a group of tabs, as Org settings' PLATFORM group (Figma F′.4). */
export const WithDivider: Story = {
  args: {
    label: "Org settings",
    tabs: [
      { id: "members", label: "Members & roles" },
      { id: "groups", label: "Groups" },
      { id: "agents", label: "Agents & policies" },
      { id: "branding", label: "Branding & customization" },
      { id: "identity-providers", label: "Identity providers", divider: "Platform" },
      { id: "signing-keys", label: "Signing keys" },
      { id: "email", label: "Email (SMTP)" },
    ],
  },
};
