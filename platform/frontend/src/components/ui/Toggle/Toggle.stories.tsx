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

/* A toggle is for a setting that takes effect right away, such as linking the
 * surface colors in Project settings (Figma G′.6). For a choice in a form
 * that's saved later, use a checkbox. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Toggle } from "./Toggle";

const meta = {
  title: "UI/Toggle",
  component: Toggle,
  args: { label: "Linked", defaultChecked: true },
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
} satisfies Meta<typeof Toggle>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The setting is on. */
export const On: Story = {};

/** The setting is off. */
export const Off: Story = { args: { defaultChecked: false } };

/** On, but it can't be changed here, e.g. a setting the org has locked. */
export const DisabledOn: Story = { args: { disabled: true } };

/** Off, and it can't be changed here. */
export const DisabledOff: Story = { args: { disabled: true, defaultChecked: false } };

/** The label is hidden where the row already says what the switch is for,
 * such as a data source card with the source's name. Screen readers still
 * hear the label. */
export const HiddenLabel: Story = {
  args: { label: "Enable MCNP Input Deck Repository", hideLabel: true },
};
