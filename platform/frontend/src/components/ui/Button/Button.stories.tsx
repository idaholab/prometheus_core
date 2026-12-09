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

/* A first story, to show the Storybook setup works (PPLT-507): the app's CSS,
 * the theme switch and the router. Button's full set of states comes in
 * PPLT-509. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "./Button";

const meta = {
  title: "UI/Button",
  component: Button,
  args: { label: "Run workflow", variant: "primary" },
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = {};

/** navTo needs the router; the preview wraps every story in one. */
export const Link: Story = {
  args: { label: "Open Jobs Console", variant: "neutral", navTo: "/jobs-console" },
};
