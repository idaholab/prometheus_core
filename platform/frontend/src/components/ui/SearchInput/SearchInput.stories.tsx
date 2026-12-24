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

/* The search field with an icon, uncontrolled (it keeps what's typed) or
 * controlled (the screen owns the value). The controlled story keeps the
 * value in the story's args, so typing and the Controls panel stay in step. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useArgs } from "storybook/preview-api";
import { SearchInput } from "./SearchInput";

/** SearchInput's props as story args: with a `value` the story controls it, without one it doesn't.
 * The meta names no `component`, since its value-and-onChange union can't take a plain `value` arg;
 * Controls still come from these args. */
type SearchInputArgs = { placeholder: string; label: string; value?: string };

const meta = {
  title: "UI/SearchInput",
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { placeholder: "Search skills...", label: "Search skills" },
  render: function Render({ value, ...args }) {
    const [, updateArgs] = useArgs();
    if (value === undefined) return <SearchInput {...args} />;
    return <SearchInput {...args} value={value} onChange={(next) => updateArgs({ value: next })} />;
  },
  decorators: [
    (Story) => (
      <div className="w-72">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<SearchInputArgs>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Uncontrolled and empty, showing its placeholder, as the Builder's Skill Library uses it. */
export const Empty: Story = {};

/** Controlled, with a search typed in: the screen filters its list on each change. */
export const WithValue: Story = {
  args: { placeholder: "Search team", label: "Search team", value: "sarah" },
};
