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

/* The Builder's error notice (Figma D.6): a red-tinted alert with a mono
 * message. Display only, with no close button or timeout yet. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ErrorToast } from "./ErrorToast";

const meta = {
  title: "UI/ErrorToast",
  component: ErrorToast,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { message: "Type mismatch: mesh → material_data" },
  decorators: [
    (Story) => (
      <div className="max-w-md">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ErrorToast>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A short message, such as a wire between two steps whose types don't match. */
export const Default: Story = {};

/** A long message wraps inside the box, which grows to fit. */
export const LongMessage: Story = {
  args: {
    message:
      "Type mismatch: mesh_generator.output (mesh) → thermal_solver.material_data (material_data). Add a converter step or pick another input.",
  },
};
