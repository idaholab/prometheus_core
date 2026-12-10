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

import type { CSSProperties } from "react";
import type { GraphEdgeKind } from "@/lib/api/types";

export interface WireData extends Record<string, unknown> {
  dashed?: boolean;
  /** A connection of the wrong type (D.6): drawn dashed in red. */
  invalid?: boolean;
  /** Shows the "+" insert button at the wire's midpoint, with its menu open (D.5). */
  insertMenu?: boolean;
  /**
   * `order`: the target only runs after the source and reads no data; drawn dotted.
   * Unset or `data` draws a solid wire.
   */
  kind?: GraphEdgeKind;
}

/** A wire still being connected (D.2), and the dash of an invalid one (D.6). */
const DASHED_STYLE: CSSProperties = { strokeDasharray: "5 4" };

/** An order wire: round dots in a muted primary, so it reads apart from a dashed wire. */
const ORDER_STYLE: CSSProperties = {
  strokeDasharray: "2 4",
  strokeLinecap: "round",
  stroke: "color-mix(in oklab, var(--color-primary) 55%, transparent)",
};

/**
 * The stroke of a wire, first match wins: `invalid` is dashed in red, `dashed`
 * is dashed ("5 4"), an `order` wire is dotted ("2 4") in a muted primary, and
 * any other wire is solid in the primary colour React Flow draws by default.
 */
export function wireStyle(data: WireData | undefined): CSSProperties {
  if (data?.invalid) return { ...DASHED_STYLE, stroke: "var(--color-error)" };
  if (data?.dashed) return DASHED_STYLE;
  if (data?.kind === "order") return ORDER_STYLE;
  return {};
}
