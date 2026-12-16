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

/* Markdown as a chat answer draws it: a GFM table in DataTable's classes, with
 * inline code, a link and each column alignment, and the same table as an
 * approval prompt (untrusted) shows it, where a link also prints its address. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Markdown } from "./Markdown";

const CHAT_TABLE = `Corrosion rates at 300 °C:

| Alloy | Environment | Rate (mm/yr) |
| :--- | :---: | ---: |
| \`316L\` | [PWR primary](https://www.nrc.gov/reactors/pwrs.html) | 0.012 |
| \`Alloy 690\` | PWR primary | 0.004 |
| \`Zircaloy-4\` | Steam | 0.031 |
`;

const meta = {
  title: "UI/Markdown",
  component: Markdown,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  // The chat bubble's text and link styling (Chat.tsx), around a bubble-wide answer
  decorators: [
    (Story) => (
      <div className="w-[40rem] max-w-full text-base text-base-content [&_a]:underline">
        <Story />
      </div>
    ),
  ],
  args: { children: CHAT_TABLE },
} satisfies Meta<typeof Markdown>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A chat answer's table: headers keep their case, and only body rows hover. */
export const ChatTable: Story = {};

/** The same table in an approval prompt: the link also shows where it goes. */
export const UntrustedTable: Story = { args: { untrusted: true } };
