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

/* A wire's insert menu (D.5), in a real browser with the app's CSS. */
import { render, screen } from "@testing-library/react";
import { Position, ReactFlow, ReactFlowProvider, type Edge, type EdgeProps, type Node } from "@xyflow/react";
import { expect, test } from "vitest";
import { setTheme, THEMES, token, TRANSPARENT } from "@/test/browserColors";
import { WorkflowWire, type WireEdge } from "./WorkflowWire";

const NODES: Node[] = [
  { id: "a", position: { x: 0, y: 0 }, data: { label: "A" } },
  { id: "b", position: { x: 0, y: 200 }, data: { label: "B" } },
];
const EDGES: Edge[] = [{ id: "w1", source: "a", target: "b", type: "wire", data: { insertMenu: true } }];
const EDGE_TYPES = {
  wire: (props: EdgeProps<WireEdge>) => <WorkflowWire {...props} sourcePosition={Position.Bottom} />,
};

for (const theme of THEMES) {
  // Behavior: the menu is outlined in line with the overlay shadow, and its
  // first item is highlighted with the neutral selected fill.
  test(`the insert menu is outlined in line, its first item in fill-selected (${theme} theme)`, async () => {
    setTheme(theme);
    render(
      <ReactFlowProvider>
        <div style={{ width: 600, height: 400 }}>
          <ReactFlow nodes={NODES} edges={EDGES} edgeTypes={EDGE_TYPES} />
        </div>
      </ReactFlowProvider>,
    );
    const menu = getComputedStyle(await screen.findByRole("menu", { name: "Insert on wire" }));
    const [first, second] = screen.getAllByRole("menuitem").map((item) => getComputedStyle(item));

    expect(menu.borderTopColor).toBe(token("line"));
    expect(menu.boxShadow).not.toBe("none");
    expect(first.backgroundColor).toBe(token("fill-selected"));
    expect(second.backgroundColor).toBe(TRANSPARENT);
  });
}
