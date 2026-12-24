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

/* A list column and a detail panel (Figma J.1, K.1), filled with ListCards as
 * the Jobs Console fills it: nothing selected, an item selected, a pinned
 * toolbar over a long list, and a page's own empty state. Clicking a card
 * shows it in the detail panel. Side by side from 1024px and stacked below,
 * so widen or narrow the canvas to see both. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Briefcase } from "lucide-react";
import { useState, type ComponentProps } from "react";
import { FilterChips } from "@/components/ui/FilterChips";
import { ListCard } from "@/components/ui/ListCard";
import { SearchInput } from "@/components/ui/SearchInput";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { StatusPill, type StatusPillTone } from "@/components/ui/StatusPill";
import { ListDetailLayout } from "./ListDetailLayout";

type Job = { id: string; title: string; meta: string; status: string; tone: StatusPillTone };

const JOBS: Job[] = [
  {
    id: "JOB-4029",
    title: "Steady-state thermal hydraulics for core run 0042",
    meta: "Thermal Analysis · Thermal Hydraulics Analyst",
    status: "running",
    tone: "progress",
  },
  {
    id: "JOB-4027",
    title: "Corrosion rate for the primary loop piping",
    meta: "Corrosion Study · Corrosion Analyst",
    status: "needs input",
    tone: "warning",
  },
  {
    id: "JOB-4021",
    title: "Radiation dose map for the spent fuel pool",
    meta: "Radiation Survey · Radiation Analyst",
    status: "failed",
    tone: "error",
  },
  {
    id: "JOB-4018",
    title: "Mesh quality check for the lower plenum",
    meta: "Mesh Review · Mesh Quality Checker",
    status: "completed",
    tone: "success",
  },
];

/** Forty jobs, enough for the list to scroll on its own. */
const MANY_JOBS: Job[] = Array.from({ length: 40 }, (_, i) => ({
  ...JOBS[i % JOBS.length],
  id: `JOB-${4029 - i}`,
}));

function JobDetails({ job }: { job: Job }) {
  return (
    <div className="flex flex-col gap-3">
      <span className="font-mono text-[11px] text-content-muted">{job.id}</span>
      <h2 className="m-0 text-lg font-bold text-base-content">{job.title}</h2>
      <p className="m-0 text-sm text-content-muted">{job.meta}</p>
      <span>
        <StatusPill label={job.status} tone={job.tone} />
      </span>
    </div>
  );
}

type DemoProps = Omit<ComponentProps<typeof ListDetailLayout>, "list" | "detail"> & {
  jobs: Job[];
  /** The job selected when the story opens; none shows the empty state. */
  initial?: string;
};

/** The layout with a list of job cards, where clicking one shows it in the detail panel. */
function JobsDemo({ jobs, initial, ...props }: DemoProps) {
  const [selected, setSelected] = useState(initial);
  const job = jobs.find((j) => j.id === selected);
  return (
    <ListDetailLayout
      {...props}
      list={jobs.map((j) => (
        <ListCard
          key={j.id}
          itemId={j.id}
          title={j.title}
          meta={j.meta}
          status={{ label: j.status, tone: j.tone }}
          tone={j.tone === "warning" || j.tone === "error" ? j.tone : "neutral"}
          selected={j.id === selected}
          onSelect={() => setSelected(j.id)}
        />
      ))}
      detail={job && <JobDetails job={job} />}
    />
  );
}

const meta = {
  title: "UI/ListDetailLayout",
  component: JobsDemo,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" }, layout: "fullscreen" },
  args: { jobs: JOBS, listLabel: "Jobs", detailLabel: "Job details", listWidth: 560 },
  argTypes: {
    jobs: { control: false },
    toolbar: { control: false },
    initial: { control: "select", options: [undefined, ...JOBS.map((job) => job.id)] },
  },
  // Keyed on the initial job, so picking one in Controls selects it again
  render: (args) => <JobsDemo key={args.initial} {...args} />,
  // A fixed height, as the app shell gives it, so each column can scroll on its own
  decorators: [
    (Story) => (
      <div className="flex h-150">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof JobsDemo>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Nothing selected yet: the detail panel shows the default empty state. */
export const NothingSelected: Story = {};

/** An item selected: its details fill the panel and its card shows as current. */
export const Selected: Story = { args: { initial: "JOB-4027" } };

/** A toolbar over the list: search and filters stay pinned while a long list scrolls under them. */
export const ToolbarAndLongList: Story = {
  args: {
    jobs: MANY_JOBS,
    toolbar: (
      <>
        <SectionLabel>Jobs</SectionLabel>
        <SearchInput placeholder="Search jobs" label="Search jobs" />
        <FilterChips
          label="Job status"
          selected="all"
          chips={[
            { id: "all", label: "All" },
            { id: "running", label: "Running" },
            { id: "needs-input", label: "Needs input" },
            { id: "failed", label: "Failed" },
          ]}
        />
      </>
    ),
  },
};

/** `listWidth` caps the list column: 420px, as the Artifacts page uses. */
export const NarrowList: Story = { args: { listWidth: 420, initial: "JOB-4029" } };

/** The page's own empty state, for when the default "Nothing selected" doesn't fit. */
export const CustomEmpty: Story = {
  args: {
    empty: {
      title: "No job selected",
      hint: "Pick a job to see its steps, artifacts and provenance.",
      icon: <Briefcase aria-hidden="true" size={24} strokeWidth={1.5} />,
    },
  },
};
