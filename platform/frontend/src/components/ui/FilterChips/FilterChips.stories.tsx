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

/* A row of pill-shaped filter chips, one pressed at a time, as the storage
 * panel's artifact types use them. The selection lives in the story's args, so
 * clicking a chip and the Controls panel stay in step. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useArgs } from "storybook/preview-api";
import { FilterChips } from "./FilterChips";

const ARTIFACT_TYPES = [
  { id: "all", label: "All" },
  { id: "report", label: "Reports" },
  { id: "mesh", label: "Meshes" },
  { id: "result", label: "Results" },
];

const meta = {
  title: "UI/FilterChips",
  component: FilterChips,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { chips: ARTIFACT_TYPES, selected: "all", label: "Artifact types" },
  argTypes: { selected: { control: "select", options: ARTIFACT_TYPES.map((chip) => chip.id) } },
  render: function Render(args) {
    const [, updateArgs] = useArgs();
    return <FilterChips {...args} onSelect={(selected) => updateArgs({ selected })} />;
  },
} satisfies Meta<typeof FilterChips>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The first chip, All, pressed: nothing is filtered out. */
export const Default: Story = {};

/** Another chip pressed: its outline, tint and bolder text move to it. */
export const Filtered: Story = { args: { selected: "mesh" } };

const SOURCE_TYPES = [
  { id: "all", label: "All" },
  { id: "s3", label: "S3 buckets" },
  { id: "deeplynx", label: "DeepLynx" },
  { id: "postgres", label: "Postgres" },
  { id: "sharepoint", label: "SharePoint" },
  { id: "local", label: "Local uploads" },
];

/** A row too long for its container wraps onto more lines. */
export const Wrapping: Story = {
  args: { label: "Source types", selected: "all", chips: SOURCE_TYPES },
  // Its own chips, so Controls offers these ids rather than the meta's artifact types
  argTypes: { selected: { options: SOURCE_TYPES.map((chip) => chip.id) } },
  decorators: [
    (Story) => (
      <div className="w-72">
        <Story />
      </div>
    ),
  ],
};
