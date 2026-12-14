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

/* The sidebar's project switcher (Figma S′.1m, PPLT-627): the brand block,
 * and its menu of the two projects, Prometheus and ONIQS. Picking one swaps
 * the branding across the app. A feature component, so it isn't listed
 * under UI. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { resetSessionState } from "@/lib/sessionState";
import { ProjectSwitcher } from "./ProjectSwitcher";
import { selectProject, type ProjectId } from "./store/branding";

const meta = {
  title: "Features/Shell/Project switcher",
  component: ProjectSwitcher,
  args: { collapsed: false },
  parameters: { a11y: { test: "error" } },
  beforeEach: ({ parameters }) => {
    // Each story starts on its own project, not an earlier story's pick. Here,
    // not in a decorator, so a re-render (a control toggled) doesn't write to
    // the store mid-render or drop the project picked in the open story
    resetSessionState();
    selectProject((parameters.project as ProjectId | undefined) ?? "prometheus");
  },
  decorators: [
    (Story) => (
      <aside className="h-80 w-64 bg-base-200 p-2">
        <Story />
      </aside>
    ),
  ],
} satisfies Meta<typeof ProjectSwitcher>;

export default meta;
type Story = StoryObj<typeof meta>;

const open: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole("button", { name: /Switch project/ }));
};

/** Prometheus picked, menu closed. */
export const Prometheus: Story = {};

/** ONIQS picked, with its placeholder logo. */
export const Oniqs: Story = { parameters: { project: "oniqs" } };

/** The menu open, Prometheus checked (Figma S′.1m). */
export const MenuOpen: Story = { play: open };

/** On the collapsed rail: the logo only, and the menu opens beside it. */
export const CollapsedMenuOpen: Story = {
  args: { collapsed: true },
  decorators: [
    (Story) => (
      <div className="w-16">
        <Story />
      </div>
    ),
  ],
  play: open,
};
