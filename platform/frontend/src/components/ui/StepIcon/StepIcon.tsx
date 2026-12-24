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

import { Ban, CircleCheck, CircleDashed, CirclePause, CircleX, LoaderCircle } from "lucide-react";

/**
 * Where one step of a piece of work is. Stopped is a step that was running or paused
 * when someone canceled the work.
 */
export type StepState = "done" | "running" | "paused" | "failed" | "stopped" | "pending";

/** Each step state's icon and color, the StatusPill tones (Figma J.1, J.4). */
const ICONS = {
  done: { Icon: CircleCheck, className: "text-success-ink" },
  running: { Icon: LoaderCircle, className: "text-primary-ink motion-safe:animate-spin" },
  paused: { Icon: CirclePause, className: "text-warning-ink" },
  failed: { Icon: CircleX, className: "text-error" },
  // The canceled job's icon in the status strip, so the two agree.
  stopped: { Icon: Ban, className: "text-content-muted" },
  pending: { Icon: CircleDashed, className: "text-content-subtle" },
} as const;

/** What a screen reader hears instead of the icon. */
const LABELS: Record<StepState, string> = {
  done: "Done",
  running: "Running",
  paused: "Paused",
  failed: "Failed",
  stopped: "Stopped",
  pending: "Not started",
};

/**
 * A step's state as an 18px icon, with its state spoken for screen readers. `label`
 * replaces the spoken word where a screen names the state differently, e.g. a skipped
 * task drawn as stopped.
 */
export function StepIcon({ state, size = 18, label }: { state: StepState; size?: number; label?: string }) {
  const { Icon, className } = ICONS[state];
  return (
    <>
      <Icon
        aria-hidden="true"
        size={size}
        strokeWidth={2}
        className={`shrink-0 ${className}`}
        data-state={state}
      />
      <span className="sr-only">{label ?? LABELS[state]}: </span>
    </>
  );
}
