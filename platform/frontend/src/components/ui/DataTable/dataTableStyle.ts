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

/* The classes DataTable draws with. Kept out of DataTable.tsx so that file
 * exports only components, which Fast Refresh needs, as buttonStyle.ts does
 * for Button. The table is DaisyUI's `table table-{size}`; the classes below
 * are what DaisyUI can't express: F.1's card, header type and metrics, and the
 * named tokens. */

export type DataTableSize = "xs" | "sm" | "md" | "lg";

/* Spelled out, so Tailwind finds each class in the source and emits it. */
const SIZE_CLASSES: Record<DataTableSize, string> = {
  xs: "table-xs",
  sm: "table-sm",
  md: "table-md",
  lg: "table-lg",
};

const FRAME_CLASSES = "rounded-lg border border-line bg-base-100";
/* DaisyUI draws the header and row rules on the cells, and its hover, in
 * color-mix and base-200; app code uses the named tokens (platform CLAUDE.md),
 * so border-line recolors those rules and hover is fill-hover. */
const TR_CLASSES = "hover:bg-fill-hover";
const TD_CLASSES = "border-line text-content-muted";
/* DaisyUI's header is 14 px semibold at 60% content, an opacity the token rule
 * forbids. F.1's is 10 px, uppercase and text-content-subtle. Labels that are
 * data, such as a CSV's column names, keep their case at the small label size,
 * in semibold text-base-content so they read stronger than the muted body. */
const TH_CLASSES = "border-line";
const TH_UPPERCASE = "text-[10px] font-medium uppercase tracking-[0.06em] text-content-subtle";
const TH_CASED = "text-xs font-semibold text-base-content";
/* F.1's metrics sit between DaisyUI's table-md (16 px padding, 14 px text) and
 * table-lg (20 px, 18 px): 20 px side padding, 13 px body text, a 40 px header
 * and 48 px rows. The other sizes keep DaisyUI's own. */
const F1_TH = "h-10 px-5";
const F1_TD = "h-12 px-5 text-[13px]";

/** The classes DataTable draws with. Markdown.tsx reuses them for tables that arrive as markup. */
export function dataTableClasses(
  size: DataTableSize = "md",
  { uppercaseHeaders = true }: { uppercaseHeaders?: boolean } = {},
): { frame: string; table: string; th: string; tr: string; td: string } {
  const f1 = size === "md";
  return {
    frame: FRAME_CLASSES,
    table: `table ${SIZE_CLASSES[size]}`,
    th: [TH_CLASSES, uppercaseHeaders ? TH_UPPERCASE : TH_CASED, f1 && F1_TH].filter(Boolean).join(" "),
    tr: TR_CLASSES,
    td: f1 ? `${TD_CLASSES} ${F1_TD}` : TD_CLASSES,
  };
}
