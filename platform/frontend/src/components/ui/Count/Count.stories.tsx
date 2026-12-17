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

/* The small neutral count beside a heading, such as a role card's member count
 * (Figma F.1): one, many, none, and a noun whose plural isn't just "s". */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Count } from "./Count";

const meta = {
  title: "UI/Count",
  component: Count,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { count: 4, noun: "member" },
} satisfies Meta<typeof Count>;

export default meta;
type Story = StoryObj<typeof meta>;

/** More than one: the noun takes an "s". */
export const Many: Story = {};

/** Exactly one: the noun stays singular. */
export const One: Story = { args: { count: 1 } };

/** None reads as a plural, "0 members". */
export const Zero: Story = { args: { count: 0 } };

/** `plural` for a noun that doesn't just add an "s". */
export const CustomPlural: Story = { args: { count: 3, noun: "policy", plural: "policies" } };
