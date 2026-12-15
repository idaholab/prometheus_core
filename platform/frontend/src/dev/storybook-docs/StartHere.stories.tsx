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

/* "Start here", first in the sidebar (main.ts's storySorts). */
import type { Meta, StoryObj } from "@storybook/react-vite";
import merges from "virtual:update-dates";
import { UpdatesPage, WelcomePage } from "./StartHerePages";
import { datedUpdates, UPDATES } from "./updates";

const meta = {
  title: "Start here",
  // A reading page: shown without the addons panel (.storybook/manager.ts)
  tags: ["page"],
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Welcome: Story = { render: () => <WelcomePage /> };
export const Updates: Story = { render: () => <UpdatesPage updates={datedUpdates(UPDATES, merges)} /> };
