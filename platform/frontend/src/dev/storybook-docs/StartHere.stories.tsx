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

/* "Start here", first in the sidebar (preview.tsx's storySort). */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { UpdatesPage, WelcomePage } from "./StartHerePages";

const meta = {
  title: "Start here",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Welcome: Story = { render: () => <WelcomePage /> };
export const Updates: Story = { render: () => <UpdatesPage /> };
