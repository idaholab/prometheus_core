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

import { render } from "@testing-library/react";
import { Position, ReactFlowProvider, type EdgeProps } from "@xyflow/react";
import { expect, test } from "vitest";
import type { TreeRelation } from "./familyTree";
import { RelationEdge, type RelationFlowEdge } from "./RelationEdge";

/** Draws one edge from (0, 0) down to (0, 100) in an SVG, the way React Flow mounts an edge. */
function drawEdge(relation: TreeRelation) {
  const props = {
    id: "e1",
    source: "a",
    target: "b",
    sourceX: 0,
    sourceY: 0,
    sourcePosition: Position.Bottom,
    targetX: 0,
    targetY: 100,
    targetPosition: Position.Top,
    data: { relation },
  } as EdgeProps<RelationFlowEdge>;
  const { container } = render(
    <ReactFlowProvider>
      <svg>
        <RelationEdge {...props} />
      </svg>
    </ReactFlowProvider>,
  );
  return container.querySelector("path.react-flow__edge-path") as SVGPathElement;
}

// Behavior: a job's inputs and outputs are joined by a solid line in the
// strong line color, between the two nodes.
test("input_to and generated are solid lines between their nodes", () => {
  for (const relation of ["input_to", "generated"] as const) {
    const path = drawEdge(relation);
    expect(path.getAttribute("d")).toMatch(/^M ?0[ ,]0.*0[ ,]100$/);
    expect(path.style.stroke).toBe("var(--color-line-strong)");
    expect(path.style.strokeDasharray).toBe("");
  }
});

// Behavior: a review (approved or awaiting) is dashed, as K.2 draws it.
test("approved and awaiting are dashed", () => {
  expect(drawEdge("approved").style.strokeDasharray).toBe("4 3");
  expect(drawEdge("awaiting").style.strokeDasharray).toBe("4 3");
});
