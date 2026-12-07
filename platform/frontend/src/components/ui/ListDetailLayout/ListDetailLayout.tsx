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

import { MousePointerClick } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { EmptyState } from "@/components/ui/EmptyState";

interface ListDetailLayoutProps {
  /**
   * Controls over the list, e.g. search and filter tabs. Pinned at the top of
   * the list column from 1024px, so they stay in reach while the list scrolls.
   */
  toolbar?: ReactNode;
  /** The list column's scrolling part: usually a list of ListCards. */
  list: ReactNode;
  /** The selected item's details. Leave it out when nothing is selected to show the empty state. */
  detail?: ReactNode;
  /** Accessible name for the list column, e.g. "Jobs". */
  listLabel: string;
  /** Accessible name for the detail panel, e.g. "Job details". */
  detailLabel: string;
  /** The list column's widest size in px from 1024px up (Jobs 560, Artifacts 420). It narrows when the sidebar leaves less room. */
  listWidth: number;
  /** What the detail panel says when nothing is selected. */
  empty?: { title: string; hint: string; icon?: ReactNode };
}

const DEFAULT_EMPTY = { title: "Nothing selected", hint: "Select an item to see its details." };

/**
 * A list column and a detail panel (Figma J.1, K.1). Side by side from 1024px, the list at up to
 * `listWidth` and each part scrolling on its own, so a long list never moves the detail panel. In
 * the list column only the list scrolls: the toolbar (search, tabs) stays pinned above it. Stacked
 * below 1024px, with the page scrolling as a whole and nothing pinned.
 */
export function ListDetailLayout({
  toolbar,
  list,
  detail,
  listLabel,
  detailLabel,
  listWidth,
  empty = DEFAULT_EMPTY,
}: ListDetailLayoutProps) {
  // A custom property, because Tailwind classes can't be built from a runtime number.
  const widthStyle = { "--list-width": `${listWidth}px` } as CSSProperties;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
      <section
        aria-label={listLabel}
        style={widthStyle}
        className="flex min-w-0 flex-col border-base-300 lg:w-[clamp(320px,45%,var(--list-width))] lg:shrink-0 lg:overflow-hidden lg:border-r"
      >
        {toolbar && <div className="flex min-w-0 shrink-0 flex-col gap-4 px-6 pt-6">{toolbar}</div>}
        {/* The only part of the column that scrolls. With a toolbar it starts 16px under it. */}
        <div
          data-testid="list-scroll"
          className={`flex min-h-0 min-w-0 flex-1 flex-col gap-4 px-6 pb-6 lg:overflow-y-auto ${toolbar ? "pt-4" : "pt-6"}`}
        >
          {list}
        </div>
      </section>

      <section
        aria-label={detailLabel}
        className="flex min-w-0 flex-1 flex-col border-t border-base-300 p-6 lg:overflow-y-auto lg:border-t-0"
      >
        {detail ?? (
          <EmptyState
            icon={empty.icon ?? <MousePointerClick aria-hidden="true" size={24} strokeWidth={1.5} />}
            title={empty.title}
            hint={empty.hint}
          />
        )}
      </section>
    </div>
  );
}
