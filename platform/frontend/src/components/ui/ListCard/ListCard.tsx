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
import { StatusPill, type StatusPillTone } from "@/components/ui/StatusPill";

/**
 * - `neutral`: nothing to act on.
 * - `warning`: needs attention, e.g. a job waiting on your input (Figma J.1).
 * - `error`: failed, e.g. a failed job (Figma J.1).
 */
export type ListCardTone = "neutral" | "warning" | "error";

/** What the card shows: its tone, unless it is selected, which wins over any tone. */
export type ListCardState = ListCardTone | "selected";

/** Fill and border per state (Figma ListCard 2383:676). A 1px border in every state, so selecting never shifts the layout. */
const STATE_CLASSES: Record<ListCardState, string> = {
  neutral: "border-line bg-base-200 hover:border-line-strong",
  selected: "border-primary-mark bg-tint-primary",
  warning: "border-warning-mark bg-tint-warning hover:bg-tint-warning-strong",
  error: "border-error-mark bg-tint-error hover:bg-tint-error-strong",
};

interface ListCardProps {
  title: string;
  /** Called on click, Enter or Space. */
  onSelect: () => void;
  selected?: boolean;
  tone?: ListCardTone;
  /** Small monospace identifier above the title, e.g. "JOB-4029". */
  itemId?: string;
  /** Decorative icon before the identifier, e.g. a file type. */
  icon?: ReactNode;
  /** Status on the right of the top row. */
  status?: { label: string; tone: StatusPillTone };
  /** One line under the title, e.g. the workflow and agent. */
  meta?: ReactNode;
  /** Anything below the meta line that differs per page, e.g. a step bar and its footer. */
  children?: ReactNode;
}

/**
 * Selectable card for the list column of a list and detail page (Figma ListCard, J.1 and K.1).
 * The shell (top row, title, meta line) is the same on every page; `children` holds what
 * differs. Selected wins over `tone`, so the selected card always looks selected.
 *
 * It's a button, so it's in the Tab order and Enter or Space selects it; `aria-current`
 * tells assistive tech which card is the one shown in the detail panel.
 */
export function ListCard({
  title,
  onSelect,
  selected = false,
  tone = "neutral",
  itemId,
  icon,
  status,
  meta,
  children,
}: ListCardProps) {
  const state: ListCardState = selected ? "selected" : tone;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected || undefined}
      data-state={state}
      className={`flex w-full min-w-0 cursor-pointer flex-col gap-2 rounded-lg border px-4 py-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark ${STATE_CLASSES[state]}`}
    >
      {/* Figma's top row: icon, then the ID over the title (2px apart), then the
          status, all aligned to the top. Sizes go on each span: the base layer
          sets span font-size, so it isn't inherited. */}
      <span className="flex w-full min-w-0 items-start gap-2.5">
        {icon && (
          <span aria-hidden="true" className="flex size-4 shrink-0 text-content-muted">
            {icon}
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          {itemId && <span className="truncate font-mono text-[11px] text-content-muted">{itemId}</span>}
          <span className="wrap-break-word text-sm font-semibold text-base-content">{title}</span>
        </span>
        {status && <StatusPill label={status.label} tone={status.tone} />}
      </span>
      {meta && <span className="min-w-0 text-xs text-content-muted">{meta}</span>}
      {children}
    </button>
  );
}
