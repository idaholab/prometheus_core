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

/* Project settings' Theme card (Figma G′.6) on placeholder content, for
 * review in both themes until it's placed on the Branding tab (PPLT-617).
 * A feature component, so it isn't listed under UI. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ProjectThemeSection } from "./ProjectThemeSection";

const meta = {
  title: "Features/Project settings/Theme card",
  component: ProjectThemeSection,
  parameters: { a11y: { test: "error" } },
  decorators: [
    (Story) => (
      <div className="w-[720px] max-w-full">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ProjectThemeSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** As G′.6 draws it: the Custom preset, the dark set, Linked on, and the failure example. */
export const Default: Story = {};
