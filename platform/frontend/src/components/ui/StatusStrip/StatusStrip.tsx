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

import type { ReactNode } from "react";

/**
 * - `neutral`: running, or nothing to review.
 * - `success`: finished, approved.
 * - `warning`: needs input, waiting on a review.
 * - `error`: failed.
 * The same meanings as ListCard's tones (Figma StatusStrip 2395:1659).
 */
export type StatusStripTone = "neutral" | "success" | "warning" | "error";

/** Fill and border per tone: a faint tint with a stronger border of the tone. */
const TONE_CLASSES: Record<StatusStripTone, string> = {
  neutral: "border-line bg-base-200",
  success: "border-line-success bg-tint-success",
  warning: "border-line-warning bg-tint-warning",
  error: "border-line-error bg-tint-error",
};

interface StatusStripProps {
  tone: StatusStripTone;
  /** One line; cut off with an ellipsis when it doesn't fit. */
  text: string;
  /** Decorative icon at the start, e.g. a spinner while running. */
  icon: ReactNode;
  /** After the text, e.g. a mini step bar or a Details link. */
  trailing?: ReactNode;
  /** A button at the end, e.g. Review in Approval Queue. */
  action?: ReactNode;
  /** Layout only (margins); styling comes from `tone`. */
  className?: string;
}

/**
 * The one-line status of the selected item, under its detail header (Figma J,
 * K). Always 44px tall and always shown, so the tabs under it start at the same
 * place for every item. Long explanations go in the tab content or a popover,
 * not here.
 */
export function StatusStrip({ tone, text, icon, trailing, action, className = "" }: StatusStripProps) {
  return (
    <div
      role="status"
      data-tone={tone}
      className={`flex h-11 min-w-0 items-center gap-2.5 rounded-lg border pr-2 pl-3.5 ${TONE_CLASSES[tone]} ${className}`}
    >
      <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
        {icon}
      </span>
      {/* Sizes go on each span: the base layer sets span font-size, so it isn't inherited. */}
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-base-content">{text}</span>
      {trailing && <span className="flex shrink-0 items-center gap-2.5 pr-1.5">{trailing}</span>}
      {action}
    </div>
  );
}
