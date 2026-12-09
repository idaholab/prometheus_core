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

/* Design token reference pages (PPLT-508). index.css is read as text, so a
 * token added or renamed there shows up here with no edit. Each page shows
 * both themes side by side, so the toolbar theme switch doesn't change them. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import indexCss from "@/index.css?raw";
import { parseThemeTokens } from "./themeTokens";
import { ColorTokens, SpacingTokens, TypeTokens } from "./TokenPages";

const tokens = parseThemeTokens(indexCss);

const meta = {
  title: "Design tokens",
  // A reading page: shown without the addons panel (.storybook/manager.ts)
  tags: ["page"],
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Color: Story = { render: () => <ColorTokens tokens={tokens} /> };
export const Type: Story = { render: () => <TypeTokens /> };
export const Spacing: Story = { name: "Spacing and shape", render: () => <SpacingTokens tokens={tokens} /> };
