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

/* Pick one option from a short row: the theme presets with their color dots
 * and the Dark | Light switch on the branding settings (Figma F′.4, G′.6).
 * The selection lives in the story's args, so clicking, the arrow keys and the
 * Controls panel stay in step. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useArgs } from "storybook/preview-api";
import { SegmentedChoice, type SegmentedChoiceOption } from "./SegmentedChoice";

/* The swatches are each preset's own colors, content rather than app styling.
 * The default preset shows the app's tokens, so it follows the theme. */
const PRESETS: SegmentedChoiceOption[] = [
  {
    value: "prometheus",
    label: "Prometheus (default)",
    swatches: ["var(--color-primary)", "var(--color-secondary)", "var(--color-base-300)"],
  },
  { value: "graphite", label: "Graphite", swatches: ["#64748b", "#94a3b8", "#1e293b"] },
  { value: "lab-green", label: "Lab green", swatches: ["#0f766e", "#10b981", "#064e3b"] },
  { value: "custom", label: "Custom…", swatches: ["#0e7490", "#f59e0b", "#164e63"] },
];

const MODES: SegmentedChoiceOption[] = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
];

const meta = {
  title: "UI/SegmentedChoice",
  component: SegmentedChoice,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { options: PRESETS, value: "prometheus", label: "Preset", onChange: () => {} },
  render: function Render(args) {
    const [, updateArgs] = useArgs();
    return <SegmentedChoice {...args} onChange={(value) => updateArgs({ value })} />;
  },
} satisfies Meta<typeof SegmentedChoice>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Theme presets as chips with three color dots, the default picked (F′.4). */
export const Presets: Story = {};

/** Another preset picked: the outline and bolder text move to it. */
export const PresetPicked: Story = { args: { value: "custom" } };

/** Chips with labels only, for named choices that have no colors. */
export const ChipsWithoutSwatches: Story = {
  args: {
    label: "Logo shape",
    value: "square",
    options: [
      { value: "square", label: "Square" },
      { value: "rounded", label: "Rounded" },
      { value: "circle", label: "Circle" },
    ],
  },
};

/** A row too long for its space wraps onto more lines. */
export const ChipsWrap: Story = {
  decorators: [
    (Story) => (
      <div className="w-80">
        <Story />
      </div>
    ),
  ],
};

/** The compact segmented look for two or three short choices: Colors for Dark | Light (G′.6). */
export const Segmented: Story = {
  args: { options: MODES, value: "dark", label: "Colors for", variant: "segmented" },
};

/** An option shown but not pickable yet; a note beside the group says why. */
export const OptionDisabled: Story = {
  args: {
    options: PRESETS.map((option) => (option.value === "custom" ? { ...option, disabled: true } : option)),
  },
};

/** The segmented look with the second option picked. */
export const SegmentedSecondPicked: Story = {
  args: { options: MODES, value: "light", label: "Colors for", variant: "segmented" },
};
