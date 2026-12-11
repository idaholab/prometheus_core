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
import { fn } from "storybook/test";
import { SaveBar } from "./SaveBar";

/* The bar sits last in a page's scrolling content area, so each story puts it
 * under a short stand-in for a settings form, in a box the width of one. */
const meta = {
  title: "UI/SaveBar",
  component: SaveBar,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  decorators: [
    (Story) => (
      <div className="flex h-64 w-[55rem] max-w-full flex-col overflow-y-auto bg-base-100">
        <div className="flex-1 p-6 text-sm text-base-content">
          Org settings › Branding &amp; customization
        </div>
        <Story />
      </div>
    ),
  ],
  args: {
    changedFields: ["Org logo"],
    onDiscard: fn(),
    onSave: fn(),
  },
} satisfies Meta<typeof SaveBar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Nothing changed since the last save: there's no bar. */
export const Hidden: Story = { args: { changedFields: [] } };

/** After a change: what changed, Discard changes and Save. */
export const Unsaved: Story = {};

/** Several changes, listed in the order the page shows them. */
export const SeveralFields: Story = { args: { changedFields: ["Org name", "Org logo", "Default theme"] } };

/** While the save is in flight: Save shows a spinner and Discard changes waits. */
export const Saving: Story = { args: { status: "saving" } };

/** The save didn't go through: the changes stay and Save becomes Try again. */
export const Failed: Story = { args: { status: "failed" } };
