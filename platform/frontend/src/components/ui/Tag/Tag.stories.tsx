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

/* The outlined label for what something is: a role, an artifact's kind, a
 * source's connector class. With an icon to tell kinds apart without color,
 * and monospace for identifiers. Pick the icon from the Controls panel. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { FileText, Shield, User } from "lucide-react";
import { StatusPill } from "@/components/ui/StatusPill";
import { Tag } from "./Tag";

const meta = {
  title: "UI/Tag",
  component: Tag,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { label: "Reviewer" },
  argTypes: {
    icon: {
      options: ["None", "Shield", "User", "FileText"],
      mapping: { None: undefined, Shield, User, FileText },
      control: "select",
    },
  },
} satisfies Meta<typeof Tag>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A role or kind, in words. Casing comes from CSS, so the label is ordinary text. */
export const Default: Story = {};

/** An icon tells kinds apart without color: Shield for admins, User for everyone else. */
export const WithIcon: Story = { args: { label: "admin", icon: Shield } };

/** Monospace, for an identifier such as a connector class rather than a word. */
export const Mono: Story = { args: { label: "s3_bucket", mono: true } };

/** A Tag says what something is and a StatusPill how it's doing; they share a height, so they line up in a row. */
export const BesideStatusPill: Story = {
  render: (args) => (
    <div className="flex items-center gap-2">
      <Tag {...args} />
      <StatusPill label="active" tone="success" />
    </div>
  ),
};
