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

interface JobLinkProps {
  id: string;
  knownJobs: ReadonlySet<string>;
  onOpenJob: (id: string) => void;
}

/**
 * Another job named in a record, e.g. where an input came from. A job on the
 * page opens in the list; one that isn't (older than the records kept, or
 * outside the date range) shows as plain text, so no link goes nowhere.
 */
export function JobLink({ id, knownJobs, onOpenJob }: JobLinkProps) {
  if (!knownJobs.has(id)) return <span className="font-mono text-[11px]">{id}</span>;
  return (
    <button
      type="button"
      onClick={() => onOpenJob(id)}
      className="cursor-pointer font-mono text-[11px] text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-primary-mark"
    >
      {id} <span aria-hidden="true">↗</span>
    </button>
  );
}
