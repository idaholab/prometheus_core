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

/* What a finished or failed job offers (Figma J.2, J.3, J.6, J.7): which
 * detail tabs it has and which opens first, the popover behind its strip's
 * link, re-running it, and the record it exports. */
import type { DetailsPopoverContent } from "@/components/ui/DetailsPopover";
import type { Job, JobStatus } from "./types";

export type DetailTab = "steps" | "artifacts" | "provenance";

/** A job that has ended keeps a record and can run again. */
export const hasEnded = (status: JobStatus) => status === "finished" || status === "failed";

/** The detail tabs a job has: Steps always; Artifacts and Provenance only with something to show. */
export function detailTabs(job: Job): { id: DetailTab; label: string; count?: number }[] {
  const tabs: { id: DetailTab; label: string; count?: number }[] = [{ id: "steps", label: "Steps" }];
  const artifacts = job.detail?.artifacts.length ?? 0;
  if (artifacts > 0) tabs.push({ id: "artifacts", label: "Artifacts", count: artifacts });
  if (job.detail?.record) tabs.push({ id: "provenance", label: "Provenance" });
  return tabs;
}

/** Finished and failed jobs open on their record; the rest on their steps. */
export function defaultTab(job: Job): DetailTab {
  return hasEnded(job.status) && job.detail?.record ? "provenance" : "steps";
}

/** What the strip's link opens: why a job is paused, or why it failed. */
export function popoverFor(job: Job): { label: string; content: DetailsPopoverContent } | undefined {
  const detail = job.detail;
  if (job.status === "needs-input" && detail?.pause) {
    return {
      label: "Details",
      content: {
        kind: "info",
        title: `Paused · waiting on ${detail.waiting?.on ?? "you"}`,
        body: detail.pause.reason,
        rows: [
          { label: "Checkpoint", value: detail.pause.checkpoint },
          { label: "Assigned to", value: detail.pause.assignedTo },
          { label: "Waiting", value: detail.waiting?.for ?? job.time },
        ],
      },
    };
  }
  if (job.status === "failed" && detail?.error) {
    return {
      label: "View error",
      content: {
        kind: "error",
        title: `Failed${detail.failedAt ? ` · ${detail.failedAt}` : ""}`,
        source: `ERROR · reported by ${detail.error.reportedBy}`,
        message: detail.error.message,
      },
    };
  }
  return undefined;
}

/**
 * A new run of a job with the same inputs: queued, nothing done yet, its steps
 * not started, nothing made, and a new record of its own once it ends.
 */
export function rerunJob(job: Job, id: string, startedAt: number, startedBy: string): Job {
  return {
    ...job,
    id,
    status: "queued",
    // Keep where it came from (the workflow or chat), drop how the old run went.
    meta: `${job.meta.split(" · ")[0]} · re-run of ${job.id}`,
    time: "0m",
    startedAt,
    stepsSoFar: job.segments ? undefined : 0,
    segments: job.segments?.map(() => ({ state: "pending" as const })),
    detail: job.detail && {
      ...job.detail,
      startedBy,
      started: "Just now",
      duration: undefined,
      waiting: undefined,
      failedAt: undefined,
      error: undefined,
      pause: undefined,
      record: undefined,
      artifacts: [],
      stages: job.detail.stages.map((stage) => ({
        ...stage,
        steps: stage.steps.map((step) => ({
          ...step,
          state: "pending" as const,
          status: "Not started",
          elapsed: undefined,
        })),
      })),
    },
  };
}

/** The next job ID after the highest one in the list, e.g. JOB-4034 after JOB-4033. */
export function nextJobId(jobs: readonly Job[]): string {
  const numbers = jobs.map((job) => Number(job.id.replace(/\D/g, ""))).filter(Number.isFinite);
  return `JOB-${Math.max(0, ...numbers) + 1}`;
}

/** The job's record as shown on the page, for Export record. */
export function exportRecord(job: Job): string {
  const detail = job.detail;
  const record = {
    id: job.id,
    title: job.title,
    status: job.status,
    source: detail?.source,
    startedBy: detail?.startedBy,
    started: detail?.started,
    // The run time the header shows; job.time is the card's age once a job ends
    duration: detail?.duration ?? job.time,
    failedAt: detail?.failedAt,
    error: detail?.error,
    inputs: detail?.record?.inputs ?? [],
    versions: detail?.record?.versions ?? [],
    steps: detail?.stages.flatMap((stage) => stage.steps) ?? [],
    artifacts: detail?.artifacts ?? [],
    events: detail?.record?.events ?? [],
    usedBy: detail?.record?.usedBy ?? [],
  };
  return JSON.stringify(record, null, 2);
}

/** Saves text as a file through the browser, as a download. */
export function downloadFile(name: string, text: string, type = "application/json") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
