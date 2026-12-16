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

/* EmptyState fills a list, panel or page that has nothing in it yet. The page
 * size (Figma J.5, K.4) is for a whole page, with room for the actions that
 * make the first item. The panel size is for an empty list inside a page. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Database, Files, Inbox, SearchX } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "./EmptyState";

const meta = {
  title: "UI/EmptyState",
  component: EmptyState,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  argTypes: { icon: { control: false }, actions: { control: false } },
} satisfies Meta<typeof EmptyState>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A page with nothing in it yet, like the Artifacts page before the first file. */
export const Page: Story = {
  args: {
    size: "page",
    icon: <Files aria-hidden="true" size={28} strokeWidth={1.5} />,
    title: "No artifacts yet",
    hint: "Artifacts show up here when an agent produces a file or when someone uploads one to this project. Each one keeps its family tree: what it was made from, what used it, and who approved it.",
    actions: (
      <>
        <Button label="Start from chat" variant="primary" size="sm" />
        <Button label="Browse workflows" outline size="sm" />
      </>
    ),
  },
};

/** The page size with no actions, for an empty page whose first item comes from somewhere else. */
export const PageWithoutActions: Story = {
  args: {
    size: "page",
    icon: <Database aria-hidden="true" size={28} strokeWidth={1.5} />,
    title: "No data sources are connected",
    hint: "Connected sources and generated artifacts will display here",
  },
};

/** An empty list or panel inside a page. */
export const Panel: Story = {
  args: {
    icon: <Inbox aria-hidden="true" size={20} />,
    title: "Nothing waiting",
    hint: "Checkpoints that need your approval show up here.",
  },
};

/** No matches: the list has items, but none fit the search, so the hint says what to change. */
export const NoMatches: Story = {
  args: {
    icon: <SearchX aria-hidden="true" size={20} />,
    title: "No matching team members",
    hint: "Try another search or role",
  },
};
