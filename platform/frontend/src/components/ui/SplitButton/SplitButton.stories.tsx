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

/* A main action joined to a menu of alternatives, as the Workflow Console's
 * Modify Plan uses it: closed, open, with descriptions, with a disabled
 * option and its reason, wide, each size and disabled. The open stories open
 * the menu in their play function, so the accessibility check covers it. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import type { ButtonSize } from "@/components/ui/Button";
import { SplitButton, type SplitButtonOption } from "./SplitButton";

const MODIFY_OPTIONS: SplitButtonOption[] = [
  {
    label: "Change this run",
    description: "Default. Tweak steps for this run only; the template is untouched.",
    onClick: fn(),
  },
  {
    label: "Edit the template",
    description: "Change Thermal Analysis for everyone (new version).",
    onClick: fn(),
  },
];

const meta = {
  title: "UI/SplitButton",
  component: SplitButton,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { label: "Modify Plan", outline: true, onClick: fn(), options: MODIFY_OPTIONS },
  argTypes: { options: { control: false } },
  // Room under the button for the menu, so it opens downward as on the page
  decorators: [
    (Story) => (
      <div className="min-h-64">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SplitButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Opens the menu from the arrow, which moves focus to the first enabled option. */
const openMenu: Story["play"] = async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await userEvent.click(canvas.getByRole("button", { name: /options$/ }));
  await expect(canvas.getByRole("menu")).toBeVisible();
};

/** Closed: the main half runs the main action and the arrow opens the menu. */
export const Default: Story = {};

/** Open, with a line under each option saying what it does. */
export const Open: Story = { play: openMenu };

/** A disabled option shows why under its label, and reads it out with it. */
export const DisabledOption: Story = {
  args: {
    label: "Run",
    variant: "primary",
    outline: false,
    options: [
      { label: "Run with defaults", onClick: fn() },
      {
        label: "Run on the cluster",
        onClick: fn(),
        disabled: true,
        disabledReason: "Connect a compute cluster in Project Settings first",
      },
    ],
  },
  play: openMenu,
};

/** `wide` fills the container: the main half stretches, the arrow stays square, and the menu matches the width (D.1). */
export const Wide: Story = {
  args: { wide: true },
  decorators: [
    (Story) => (
      <div className="w-80">
        <Story />
      </div>
    ),
  ],
  play: openMenu,
};

/** `disabled` turns off both halves, for when the main action is unavailable too. */
export const Disabled: Story = { args: { disabled: true } };

/** With no options the arrow is disabled. */
export const NoOptions: Story = { args: { options: [] } };

const SIZES: ButtonSize[] = ["xs", "sm", "md", "lg"];

/** Each size, matching a Button of the same size; the arrow's icon scales with it. */
export const Sizes: Story = {
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      {SIZES.map((size) => (
        <SplitButton key={size} {...args} size={size} label={`Modify Plan (${size})`} />
      ))}
    </div>
  ),
};

/** The main action in primary, the way a page's first action reads. */
export const Primary: Story = { args: { variant: "primary", outline: false } };
