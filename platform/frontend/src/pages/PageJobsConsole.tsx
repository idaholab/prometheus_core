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
  cancelJob,
  nextJobId,
  rerunJob,
  inDateRange,
  LayoutJobsConsole,
  sortJobs,
  tabCounts,
  tabOf,
  type DateRange,
  type Job,
  type JobTab,
} from "@/features/jobs";
import { useCurrentUser } from "@/features/auth";
import { usePageHeader } from "@/features/shell";
import { filterList } from "@/lib/listFilter";
import { placeholderJobs } from "./jobsConsolePlaceholders";

// The search reads the ID, title and meta line (which holds the workflow, agent or chat).
const SEARCH = { searchFields: [(j: Job) => j.id, (j: Job) => j.title, (j: Job) => j.meta] } as const;

interface PageJobsConsoleProps {
  /** For tests; the page shows the placeholder jobs. */
  jobs?: readonly Job[];
  /** For tests: the time the date range counts back from. */
  now?: number;
}

/**
 * Jobs Console section page: owns the jobs (and canceling one), search,
 * status tab, date range and selection, and the page header. Layout lives in
 * LayoutJobsConsole; the placeholder jobs in jobsConsolePlaceholders.ts.
 */
export function PageJobsConsole({ jobs: given, now: givenNow }: PageJobsConsoleProps) {
  usePageHeader({ title: "Jobs Console" });
  const user = useCurrentUser();

  // Fixed for the page's life, so the list doesn't shift while it's open.
  const [now] = useState(() => givenNow ?? Date.now());
  // In state, so canceling a job changes it everywhere it shows.
  const [jobs, setJobs] = useState<readonly Job[]>(() => given ?? placeholderJobs(now));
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
      onCancel={(id) => setJobs((all) => all.map((job) => (job.id === id ? cancelJob(job) : job)))}
      onRerun={(id) => {
        const source = jobs.find((job) => job.id === id)!;
        const rerun = rerunJob(source, nextJobId(jobs), Date.now(), user?.identifier ?? "You");
        setJobs((all) => [rerun, ...all]);
        // Show it: only ended jobs re-run, so this is from All, Finished or
        // Failed, and the queued run is on All.
        setTab("all");
        setSelectedId(rerun.id);
      }}
      onOpenJob={(id) => {
        // Clear what could hide the job, so the link always lands on it.
        setQuery("");
        setTab("all");
        setRange("all");
        setSelectedId(id);
      }}
      knownJobs={new Set(jobs.map((job) => job.id))}
      paths={{ conversation: PATHS.home, workflows: PATHS.workflows, approvalQueue: PATHS.approvalQueue }}
    />
  );
}
