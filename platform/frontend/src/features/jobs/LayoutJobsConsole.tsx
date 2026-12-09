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

import { Calendar, SquareTerminal } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListDetailLayout } from "@/components/ui/ListDetailLayout";
import { SearchInput } from "@/components/ui/SearchInput";
import { Select } from "@/components/ui/Select";
import { Tabs } from "@/components/ui/Tabs";
import { JobCard } from "./JobCard";
import {
  DATE_RANGE_LABELS,
  DATE_RANGES,
  JOB_TAB_LABELS,
  JOB_TABS,
  type DateRange,
  type JobTab,
} from "./jobProgress";
import type { Job } from "./types";

interface LayoutJobsConsoleProps {
  /** Whether any job exists before search, tabs and date range; picks the list or the empty page. */
  hasJobs: boolean;
  /** The jobs to show, filtered and in list order. */
  jobs: readonly Job[];
  counts: Record<JobTab, number>;
  tab: JobTab;
  onTabChange: (tab: JobTab) => void;
  query: string;
  onQueryChange: (query: string) => void;
  range: DateRange;
  onRangeChange: (range: DateRange) => void;
  selectedId?: string;
  onSelect: (id: string) => void;
  /** Where the empty page's buttons go. */
  chatPath: string;
  workflowsPath: string;
}

/**
 * Jobs Console layout (Figma J.1, J.5, J.8): a search box, the status tabs and
 * the job list on the left, the selected job on the right; or, with no jobs at
 * all, the empty page. Display only; PageJobsConsole supplies the data and state.
 */
export function LayoutJobsConsole({
  hasJobs,
  jobs,
  counts,
  tab,
  onTabChange,
  query,
  onQueryChange,
  range,
  onRangeChange,
  selectedId,
  onSelect,
  chatPath,
  workflowsPath,
}: LayoutJobsConsoleProps) {
  if (!hasJobs) {
    return (
      <EmptyState
        size="page"
        icon={<SquareTerminal aria-hidden="true" size={28} strokeWidth={1.5} />}
        title="No jobs yet"
        hint="Jobs show up here when a workflow runs: started from chat, or from a workflow template. You'll see each step's progress, what it produced, and a full record of how it was made."
        actions={
          <>
            <Button label="Start from chat" variant="primary" size="sm" navTo={chatPath} />
            <Button label="Browse workflows" outline size="sm" navTo={workflowsPath} />
          </>
        }
      />
    );
  }

  const selected = jobs.find((job) => job.id === selectedId);
  const tabLabel = JOB_TAB_LABELS[tab];
  const rangeLabel = DATE_RANGE_LABELS[range];

  return (
    <ListDetailLayout
      listLabel="Jobs"
      detailLabel="Job details"
      listWidth={560}
      empty={{ title: "No job selected", hint: "Select a job to see its steps." }}
      // Search, date range, tabs and the label row stay pinned; only the cards scroll.
      toolbar={
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-3">
            <div className="flex gap-2">
              <div className="min-w-0 flex-1">
                <SearchInput
                  label="Search jobs"
                  placeholder="Search jobs, workflows, or agents"
                  value={query}
                  onChange={onQueryChange}
                />
              </div>
              <Select
                label="Date range"
                options={DATE_RANGES}
                value={range}
                onChange={onRangeChange}
                icon={<Calendar size={14} />}
                className="w-auto shrink-0"
              />
            </div>
            <Tabs
              label="Job status"
              tabs={JOB_TABS.map((t) => ({ ...t, count: counts[t.id] }))}
              selected={tab}
              onChange={onTabChange}
              panelId="jobs-list"
            />
          </div>
          <div className="flex items-center justify-between gap-4 font-mono text-[11px] uppercase">
            <span className="font-mono text-[11px] text-base-content/70">
              {tabLabel} jobs · {rangeLabel}
            </span>
            <span className="font-mono text-[11px] text-base-content/50">Sort: Needs attention first</span>
          </div>
        </div>
      }
      list={
        // 4px more than the layout's 16px, for Figma's 20px between the label row and the first card.
        <div className="pt-1">
          <div id="jobs-list" role="tabpanel" aria-label={`${tabLabel} jobs`}>
            {jobs.length === 0 ? (
              <p className="m-0 py-8 text-center text-sm text-base-content/60">No matching jobs.</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {jobs.map((job) => (
                  <li key={job.id}>
                    <JobCard job={job} selected={job.id === selectedId} onSelect={() => onSelect(job.id)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      }
      detail={
        selected && (
          // The detail panel comes with PPLT-553; for now it names the job.
          <div className="flex flex-col gap-0.5">
            <span className="font-mono text-[11px] text-base-content/70">{selected.id}</span>
            <h2 className="m-0 text-lg font-semibold text-base-content">{selected.title}</h2>
          </div>
        )
      }
    />
  );
}
