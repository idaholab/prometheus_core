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

/* Tabs in each variant, with counts, keyboard focus and a divider (PPLT-615, PPLT-614). The
 * selection is held in the story, so clicking and the arrow keys work. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";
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

/** Tabs on a faint full-width rule, the selected one underlined, for a page's sections (Figma E.1). */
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

/** No rule, the selected tab filled, for a toolbar such as the Builder's Canvas and History (PPLT-409 D.2a). */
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

/** Reach the selected tab with the keyboard, so its focus ring shows. */
const focusTab: Story["play"] = async ({ canvasElement }) => {
  await userEvent.tab();
  await expect(within(canvasElement).getByRole("tab", { selected: true })).toHaveFocus();
};

/** The shared focus ring on an underline tab, set off the label. */
export const UnderlineFocused: Story = { args: Underline.args, play: focusTab };

/** The shared focus ring on a pill tab. */
export const PillFocused: Story = { args: Pill.args, play: focusTab };
/** A divider before a group of tabs, as in Org settings' PLATFORM group (Figma F′.4). */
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
