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

import { render, screen } from "@testing-library/react";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { expect, test } from "vitest";
import { WorkflowAgentNode, type AgentNode, type AgentNodeData } from "./WorkflowGraphNodes";

function drawAgent(data: AgentNodeData) {
  const props = { id: "n1", type: "agent", data } as NodeProps<AgentNode>;
  render(
    <ReactFlowProvider>
      <WorkflowAgentNode {...props} />
    </ReactFlowProvider>,
  );
}

const STEP = { name: "Get Material Data", input: "material_id", output: "result", width: 200 };

test("a run step shows its status pill and its EST row", () => {
  drawAgent({ ...STEP, status: "done", est: "40s" });

  expect(screen.getByText("Done")).toBeInTheDocument();
  expect(screen.getByText("EST")).toBeInTheDocument();
  expect(screen.getByText("40s")).toBeInTheDocument();
});

test("a template step has no status pill and no EST row", () => {
  drawAgent(STEP);

  expect(screen.getByText("Get Material Data")).toBeInTheDocument();
  expect(screen.getByText("IN")).toBeInTheDocument();
  expect(screen.queryByText("EST")).not.toBeInTheDocument();
  expect(screen.queryByText("Done")).not.toBeInTheDocument();
});
