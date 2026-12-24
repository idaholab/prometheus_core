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

/* The uppercase section heading: the content screens' default and the
 * Builder's small mono panel heading, at the heading level the page outline
 * needs. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { SectionLabel } from "./SectionLabel";

const meta = {
  title: "UI/SectionLabel",
  component: SectionLabel,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { children: "Connected Data Sources" },
  argTypes: { children: { control: "text" } },
} satisfies Meta<typeof SectionLabel>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A section heading on a content screen or info panel (Figma G.1, F.1, E.1), an h2 by default. */
export const Default: Story = {};

/** The Builder's tool panel heading (D.2): smaller, monospace and spaced out. */
export const Panel: Story = { args: { children: "Skill Library", variant: "panel" } };

/** `as="h3"` for a heading inside a section, such as Brand and Surface on a theme card. It looks the same. */
export const Subheading: Story = { args: { children: "Brand", as: "h3" } };

/** A long heading wraps rather than running out of its column. */
export const LongText: Story = {
  args: { children: "Role-Based Access Control (RBAC) Schema" },
  decorators: [
    (Story) => (
      <div className="w-48">
        <Story />
      </div>
    ),
  ],
};
