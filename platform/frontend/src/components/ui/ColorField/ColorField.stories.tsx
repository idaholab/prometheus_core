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
import { useState } from "react";
import { userEvent, within } from "storybook/test";
import { ColorField } from "./ColorField";

/* The widths are the Theme card's columns in Figma G′.6 (331px), with room
 * under the field for its panel. */
const meta = {
  title: "UI/ColorField",
  component: ColorField,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  decorators: [
    (Story) => (
      <div className="min-h-48 w-[331px]">
        <Story />
      </div>
    ),
  ],
  args: { label: "Primary", value: "#0E7490", onChange: () => {} },
  // Holds the value, so picking and typing in the story change it
  render: function Render(args) {
    const [value, setValue] = useState(args.value);
    return <ColorField {...args} value={value} onChange={setValue} />;
  },
} satisfies Meta<typeof ColorField>;

export default meta;
type Story = StoryObj<typeof meta>;

const open: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getAllByRole("button")[0]);
};

/** A brand color row: swatch, label and hex. */
export const Row: Story = {};

/** A row with the line under it saying where the color is used. */
export const RowWithDescription: Story = {
  args: { description: "Buttons, links, selection. Text on it is set for you." },
};

/** Open: the browser's color picker and a hex field. A valid hex applies as it's typed. */
export const Open: Story = { play: open };

/** An invalid hex shows an error and isn't applied. */
export const InvalidHex: Story = {
  play: async (context) => {
    await open(context);
    const field = within(context.canvasElement).getByRole("textbox", { name: "Hex value" });
    await userEvent.clear(field);
    await userEvent.type(field, "#12zz{Enter}");
  },
};

/** The base colors: three tiles in a row. */
export const Tiles: Story = {
  render: () => (
    <div className="flex gap-1.5">
      <ColorField layout="tile" label="Page" value="#0B1416" onChange={() => {}} />
      <ColorField layout="tile" label="Panels" value="#081012" onChange={() => {}} />
      <ColorField layout="tile" label="Lines" value="#050B0C" onChange={() => {}} />
    </div>
  ),
};

/** With Linked on: Page is set, and Panels and Lines step from it, so they're disabled. */
export const TilesLinked: Story = {
  render: () => (
    <div className="flex gap-1.5">
      <ColorField layout="tile" label="Page" value="#0B1416" onChange={() => {}} />
      <ColorField layout="tile" label="Panels" value="#081012" onChange={() => {}} disabled />
      <ColorField layout="tile" label="Lines" value="#050B0C" onChange={() => {}} disabled />
    </div>
  ),
};

/** A disabled row. */
export const RowDisabled: Story = { args: { disabled: true } };
