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

import { segmentFill } from "./jobProgress";
import type { JobSegment, StepState } from "./types";

/** Each segment in its own step's status mark color, the StatusPill tones (Figma J.1), which
 * passes 3:1 on the track in both themes. */
const FILL: Record<StepState, string> = {
  done: "bg-success-mark",
  running: "bg-primary-mark",
  paused: "bg-warning-mark",
  failed: "bg-error-mark",
  stopped: "",
  pending: "",
};

/**
 * One segment per step (or stage) of a job, 4px tall and 3px apart, over a
 * base-300 track. Decorative: the footer under it says the same in words.
 */
export function StepBar({ segments }: { segments: readonly JobSegment[] }) {
  return (
    <span aria-hidden="true" className="flex w-full gap-[3px]" data-testid="step-bar">
      {segments.map((segment, i) => (
        <span
          key={i}
          className="relative h-1 flex-1 overflow-hidden rounded-sm bg-base-300"
          data-state={segment.state}
        >
          <span
            className={`absolute inset-y-0 left-0 ${FILL[segment.state]}`}
            style={{ width: `${segmentFill(segment)}%` }}
          />
        </span>
      ))}
    </span>
  );
}
