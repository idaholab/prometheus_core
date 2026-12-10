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

import { ListCard } from "@/components/ui/ListCard";
import { cardTone, footerText, pillFor, timeText } from "./jobProgress";
import { StepBar } from "./StepBar";
import type { Job } from "./types";

interface JobCardProps {
  job: Job;
  selected: boolean;
  onSelect: () => void;
}

/** A job in the Jobs Console list (Figma J.1, J.8): a ListCard with the step bar and footer. */
export function JobCard({ job, selected, onSelect }: JobCardProps) {
  const footer = footerText(job);
  const time = timeText(job);

  return (
    <ListCard
      itemId={job.id}
      title={job.title}
      meta={job.meta}
      status={pillFor(job.status)}
      tone={cardTone(job.status)}
      selected={selected}
      onSelect={onSelect}
    >
      {job.segments && <StepBar segments={job.segments} />}
      {/* Sizes go on each span: the base layer sets span font-size, so it isn't inherited. */}
      <span className="flex w-full min-w-0 items-center justify-between gap-2">
        <span
          className={`min-w-0 truncate font-mono text-[11px] uppercase ${footer.error ? "text-error" : "text-base-content/70"}`}
        >
          {footer.text}
        </span>
        <span className="shrink-0 font-mono text-[11px] text-base-content/50">
          {time.label && <span className="font-mono text-[11px] uppercase">{time.label} </span>}
          {time.value}
        </span>
      </span>
    </ListCard>
  );
}
