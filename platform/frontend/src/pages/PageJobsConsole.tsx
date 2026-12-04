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

import { useMemo, useState } from "react";
import { PATHS } from "@/app/paths";
import {
  inDateRange,
  LayoutJobsConsole,
  sortJobs,
  tabCounts,
  tabOf,
  type DateRange,
  type Job,
  type JobTab,
} from "@/features/jobs";
import { usePageHeader } from "@/features/shell";
import { filterList } from "@/lib/listFilter";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Placeholder jobs from Figma J.1 and J.8, started minutes to weeks before
// `now` so each date range shows a different list. Real jobs come from the
// Task Graph once the backend serves them across conversations.
const placeholderJobs = (now: number): Job[] => [
  {
    id: "JOB-4032",
    title: "Fuel Assembly Mesh Validation",
    status: "needs-input",
    meta: "TH-COUPLED-RC7 · waiting on your approval",
    segments: [{ state: "done" }, { state: "paused" }, { state: "pending" }],
    time: "4m",
    startedAt: now - 9 * MINUTE,
  },
  {
    id: "JOB-4029",
    title: "Thermal-Hydraulic Solve [RC-7]",
    status: "running",
    meta: "TH-COUPLED-RC7 · Thermal-Hydraulic Modeler v2.4",
    segments: [{ state: "done" }, { state: "done" }, { state: "running", percent: 68 }, { state: "pending" }],
    time: "18m 04s",
    startedAt: now - 18 * MINUTE,
  },
  {
    id: "JOB-4033",
    title: "Compare SS316 and Alloy 690 corrosion",
    status: "running",
    meta: "CHAT TURN · “Thermal Analysis RC-7”",
    stepsSoFar: 3,
    time: "4m 12s",
    startedAt: now - 4 * MINUTE,
  },
  {
    id: "JOB-4031",
    title: "Comprehensive Material Analysis [SS316]",
    status: "running",
    meta: "WORKFLOW comprehensive_material_analysis v1.2.0",
    byStage: true,
    segments: [{ state: "done" }, { state: "running", stepsDone: 1, stepsTotal: 3 }, { state: "pending" }],
    time: "24m 10s",
    startedAt: now - 24 * MINUTE,
  },
  {
    id: "JOB-4027",
    title: "Structural FEA · RPV Nozzle",
    status: "failed",
    meta: "STRESS-QUAL-WELD · failed at Load case solve",
    segments: [{ state: "done" }, { state: "failed" }, { state: "pending" }],
    time: "2h ago",
    startedAt: now - 2 * HOUR,
  },
  {
    id: "JOB-4030",
    title: "Coolant Loop CFD Sweep",
    status: "queued",
    meta: "COOLANT-CFD-D-T · 1st in queue",
    segments: [{ state: "pending" }, { state: "pending" }, { state: "pending" }, { state: "pending" }],
    time: "3m",
    startedAt: now - 3 * MINUTE,
  },
  {
    id: "JOB-4028",
    title: "Mesh Refinement Pipeline",
    status: "finished",
    meta: "MESH-REFINE · Mesh Generator v1.8",
    segments: [{ state: "done" }, { state: "done" }, { state: "done" }, { state: "done" }],
    time: "32m 10s",
    startedAt: now - 3 * DAY,
  },
  {
    id: "JOB-3988",
    title: "Coolant Loop Baseline",
    status: "finished",
    meta: "COOLANT-CFD-D-T · CFD Solver v4.0",
    segments: [{ state: "done" }, { state: "done" }, { state: "done" }],
    time: "41m 02s",
    startedAt: now - 12 * DAY,
  },
  {
    id: "JOB-3874",
    title: "Reactor Assembly QA",
    status: "finished",
    meta: "MESH-REFINE · Mesh Generator v1.6",
    segments: [{ state: "done" }, { state: "done" }],
    time: "1h 05m",
    startedAt: now - 45 * DAY,
  },
];

// The search reads the ID, title and meta line (which holds the workflow, agent or chat).
const SEARCH = { searchFields: [(j: Job) => j.id, (j: Job) => j.title, (j: Job) => j.meta] } as const;

interface PageJobsConsoleProps {
  /** For tests; the page shows the placeholder jobs. */
  jobs?: readonly Job[];
  /** For tests: the time the date range counts back from. */
  now?: number;
}

/**
 * Jobs Console section page: owns the jobs, search, status tab and selection,
 * and the page header. Layout lives in LayoutJobsConsole.
 */
export function PageJobsConsole({ jobs: given, now: givenNow }: PageJobsConsoleProps) {
  usePageHeader({ title: "Jobs Console" });

  // Fixed for the page's life, so the list doesn't shift while it's open.
  const [now] = useState(() => givenNow ?? Date.now());
  const jobs = useMemo(() => given ?? placeholderJobs(now), [given, now]);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<JobTab>("all");
  const [range, setRange] = useState<DateRange>("week");
  const sorted = useMemo(() => sortJobs(jobs), [jobs]);
  const [selectedId, setSelectedId] = useState<string | undefined>(() => sorted[0]?.id);

  // Counts follow the date range and search, so a tab never promises jobs the list won't show.
  const searched = useMemo(
    () => filterList(inDateRange(sorted, range, now), SEARCH, { query, facet: "all" }),
    [sorted, range, now, query],
  );
  const visible = tab === "all" ? searched : searched.filter((job) => tabOf(job.status) === tab);

  return (
    <LayoutJobsConsole
      hasJobs={jobs.length > 0}
      jobs={visible}
      counts={tabCounts(searched)}
      tab={tab}
      onTabChange={setTab}
      query={query}
      onQueryChange={setQuery}
      range={range}
      onRangeChange={setRange}
      selectedId={selectedId}
      onSelect={setSelectedId}
      chatPath={PATHS.home}
      workflowsPath={PATHS.workflows}
    />
  );
}
