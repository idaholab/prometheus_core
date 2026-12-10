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

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  hint: string;
  /**
   * - `panel` (default): a boxed icon and small title, for an empty list or panel.
   * - `page`: a round tinted icon, a larger title and room for actions, for a
   *   page with nothing in it yet (Figma J.5).
   */
  size?: "panel" | "page";
  /** Buttons under the hint, e.g. where to go to make the first item. */
  actions?: ReactNode;
}

const SIZE_CLASSES = {
  panel: {
    gap: "gap-4",
    icon: "rounded-2xl border border-base-300 bg-base-200 p-4 text-base-content/40",
    text: "space-y-1.5",
    title: "font-semibold",
    hint: "text-xs text-base-content/60",
  },
  page: {
    gap: "gap-3",
    icon: "rounded-full bg-primary/12 p-3.5 text-primary-text",
    text: "flex max-w-110 flex-col gap-3",
    title: "text-lg font-bold",
    hint: "text-[13px] text-base-content/70",
  },
} as const;

/** Centred placeholder for an empty list, panel or page: icon, title, hint and optional actions. */
export function EmptyState({ icon, title, hint, size = "panel", actions }: EmptyStateProps) {
  const classes = SIZE_CLASSES[size];
  return (
    <div className={`flex flex-1 flex-col items-center justify-center px-6 text-center ${classes.gap}`}>
      <div className={`flex items-center justify-center ${classes.icon}`}>{icon}</div>
      <div className={classes.text}>
        <p className={`m-0 text-base-content ${classes.title}`}>{title}</p>
        <p className={`m-0 ${classes.hint}`}>{hint}</p>
      </div>
      {actions && <div className="flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}
