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
import type { WireData } from "./wireStyle";
import { WorkflowWire, type WireEdge } from "./WorkflowWire";

/** Draws one wire from (0, 0) down to (0, 100) in an SVG, the way React Flow mounts an edge. */
function drawWire(data: WireData) {
  const props = {
    id: "w1",
    source: "a",
    target: "b",
    sourceX: 0,
    sourceY: 0,
    sourcePosition: Position.Bottom,
    targetX: 0,
    targetY: 100,
    targetPosition: Position.Top,
    data,
  } as EdgeProps<WireEdge>;
  const { container } = render(
    <ReactFlowProvider>
      <svg>
        <WorkflowWire {...props} />
      </svg>
    </ReactFlowProvider>,
  );
  const path = container.querySelector("path.react-flow__edge-path");
  expect(path).not.toBeNull();
  return path as SVGPathElement;
}

test("an order wire is drawn as a curve between its ends with the dotted order stroke", () => {
  const path = drawWire({ kind: "order" });

  expect(path.getAttribute("d")).toMatch(/^M0,0 C.* 0,100$/);
  expect(path.style.strokeDasharray).toBe("2 4");
  expect(path.style.strokeLinecap).toBe("round");
});

test("a data wire is drawn solid", () => {
  const path = drawWire({ kind: "data" });

  expect(path.style.strokeDasharray).toBe("");
});
