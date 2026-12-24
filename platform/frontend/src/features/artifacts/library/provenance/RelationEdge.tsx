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

import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type Edge, type EdgeProps } from "@xyflow/react";
import type { TreeRelation } from "./familyTree";

export type RelationFlowEdge = Edge<{ relation: TreeRelation }, "relation">;

/** An edge with its verb (Figma K.2): solid for a job's inputs and outputs, dashed for a review. */
export function RelationEdge({ id, data, ...props }: EdgeProps<RelationFlowEdge>) {
  const [path, labelX, labelY] = getSmoothStepPath({ ...props, borderRadius: 8 });
  const relation = data!.relation;
  const review = relation === "approved" || relation === "awaiting";
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        style={{
          stroke: "var(--color-line-strong)",
          strokeWidth: 1.5,
          strokeDasharray: review ? "4 3" : undefined,
        }}
      />
      <EdgeLabelRenderer>
        <span
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          className="pointer-events-none absolute rounded bg-base-100 px-1.25 py-px font-mono text-[10px] leading-3 text-content-subtle"
        >
          {relation}
        </span>
      </EdgeLabelRenderer>
    </>
  );
}
