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

/* DataTable as the screens use it: F.1's team table by default, DaisyUI's
 * sizes, striped rows and pinned header, a table inside a card, a column that
 * wraps, and the messages for an empty or filtered-out table. Click a sortable
 * header to sort by it. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { DataTable, type DataTableColumn } from "./DataTable";

type Member = { id: string; name: string; email: string; role: string; runs: number; joined: string };

const MEMBERS: Member[] = [
  {
    id: "1",
    name: "Sarah Chen",
    email: "sarah.chen@inl.gov",
    role: "Reviewer",
    runs: 42,
    joined: "2026-03-14",
  },
  {
    id: "2",
    name: "Aris Thorne",
    email: "aris.thorne@inl.gov",
    role: "Analyst",
    runs: 7,
    joined: "2026-06-02",
  },
  {
    id: "3",
    name: "Elena Rostova",
    email: "elena.rostova@inl.gov",
    role: "Admin",
    runs: 118,
    joined: "2025-11-20",
  },
  {
    id: "4",
    name: "Marcus Webb",
    email: "marcus.webb@inl.gov",
    role: "Analyst",
    runs: 19,
    joined: "2026-08-09",
  },
];

const COLUMNS: DataTableColumn<Member>[] = [
  {
    id: "name",
    header: "Name",
    value: (m) => m.name,
    sortable: true,
    className: "font-semibold text-base-content",
  },
  { id: "email", header: "Email", value: (m) => m.email },
  { id: "role", header: "Role", value: (m) => m.role, sortable: true },
  { id: "runs", header: "Runs", value: (m) => m.runs, sortable: true, align: "right" },
  { id: "joined", header: "Joined", value: (m) => m.joined, sortable: true },
];

const meta = {
  title: "UI/DataTable",
  component: DataTable,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { data: MEMBERS, columns: COLUMNS, rowId: (m) => m.id, label: "Team members" },
} satisfies Meta<typeof DataTable<Member>>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Figma F.1: the rounded card, uppercase labels, 48 px rows and a pinned header. */
export const Default: Story = {};

/** DaisyUI's `table-xs`, for dense data such as an artifact's CSV. */
export const SizeXs: Story = { args: { size: "xs" } };

/** DaisyUI's `table-sm`, the size chat Markdown tables use. */
export const SizeSm: Story = { args: { size: "sm" } };

/** `md`, the default, is F.1's metrics: 20 px side padding and 13 px text. */
export const SizeMd: Story = { args: { size: "md" } };

/** DaisyUI's `table-lg`. */
export const SizeLg: Story = { args: { size: "lg" } };

/** Striped rows, for long tables of data that are read across. */
export const Zebra: Story = { args: { zebra: true } };

type Reading = { id: string; time: string; sensor: string; temp: number };

const READINGS: Reading[] = Array.from({ length: 40 }, (_, i) => ({
  id: String(i),
  time: `2026-12-15 08:${String(i).padStart(2, "0")}`,
  sensor: `TC-${(i % 4) + 1}`,
  temp: Math.round((588 + ((i * 37) % 29) + i / 10) * 10) / 10,
}));

const READING_COLUMNS: DataTableColumn<Reading>[] = [
  { id: "time", header: "time", value: (r) => r.time, sortable: true },
  { id: "sensor", header: "sensor", value: (r) => r.sensor, sortable: true },
  {
    id: "temp",
    header: "temp_K",
    value: (r) => r.temp,
    sortable: true,
    align: "right",
    className: "tabular-nums",
  },
];

/** A height cap: the body scrolls and the header stays at the top. This is the
 * artifact viewer's table: `xs`, striped, unframed in its base-200 card, and
 * data labels that keep their case. */
export const PinnedHeader: Story = {
  render: () => (
    <div className="rounded-lg border border-line bg-base-200">
      <DataTable
        data={READINGS}
        columns={READING_COLUMNS}
        rowId={(r) => r.id}
        label="Thermocouple readings"
        size="xs"
        zebra
        framed={false}
        uppercaseHeaders={false}
        maxHeight="16rem"
      />
    </div>
  ),
};

/** `pinRows={false}`: the same capped table, but the header scrolls away with the rows. */
export const UnpinnedHeader: Story = {
  render: () => (
    <DataTable
      data={READINGS}
      columns={READING_COLUMNS}
      rowId={(r) => r.id}
      label="Thermocouple readings"
      size="xs"
      zebra
      pinRows={false}
      uppercaseHeaders={false}
      maxHeight="16rem"
    />
  ),
};

/** `maxRows={10}` on 40 readings: only the first 10 are drawn, and a sort still
 * ranks all 40, so sorting temp_K descending shows the 10 hottest. */
export const MaxRows: Story = {
  render: () => (
    <DataTable
      data={READINGS}
      columns={READING_COLUMNS}
      rowId={(r) => r.id}
      label="Thermocouple readings"
      size="xs"
      uppercaseHeaders={false}
      maxRows={10}
    />
  ),
};

/** Inside a card that already draws the border, so the table draws none of its own. */
export const Unframed: Story = {
  args: { framed: false },
  decorators: [
    (Story) => (
      <section className="rounded-lg border border-line bg-base-100 py-4">
        <h2 className="m-0 mb-2 px-5 text-sm font-semibold text-base-content">Team members</h2>
        <Story />
      </section>
    ),
  ],
};

type StoredFile = { id: string; name: string; agent: string; size: string };

const FILES: StoredFile[] = [
  {
    id: "1",
    name: "reactor_core_thermal_hydraulics_steady_state_run_0042_results.csv",
    agent: "Thermal Hydraulics Analyst",
    size: "2.4 MB",
  },
  { id: "2", name: "mesh_quality_report.json", agent: "Mesh Quality Checker", size: "18 KB" },
];

/** A column with `wrap` breaks long file names onto more lines instead of
 * widening a narrow table; the other columns stay on one line. */
export const WrappingColumn: Story = {
  render: () => (
    <div className="w-80">
      <DataTable
        data={FILES}
        columns={[
          { id: "name", header: "Name", value: (f) => f.name, wrap: true },
          { id: "agent", header: "Agent", value: (f) => f.agent, wrap: true },
          { id: "size", header: "Size", value: (f) => f.size, align: "right" },
        ]}
        rowId={(f) => f.id}
        label="Files"
      />
    </div>
  ),
};

/** No rows at all: the empty message shows inside the card. */
export const Empty: Story = { args: { data: [], empty: "No team members yet." } };

/** Rows exist but the search hides them all, so the message says to change it. */
export const NoMatches: Story = {
  args: { search: "zirconium", noMatches: "No team members match your search." },
};
