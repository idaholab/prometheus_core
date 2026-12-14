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

/* The workflow templates the tests share. The seed is the client-agent's golden
 * output for comprehensive_material_analysis, which backend/tests/test_workflows.py
 * validates as a WorkflowDetail, so the tests and the backend read the same
 * template. The other one is made up. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Workflow, WorkflowDetail } from "@/lib/api/types";

/* Read at run time, not imported: tsc checks src/ in the frontend image, which
 * holds no platform/agents/, so a static import of the file would fail its build.
 * A path, not a URL: jsdom's URL is not one that readFileSync accepts. */
const GOLDEN = join(
  import.meta.dirname,
  "../../../agents/client-agent/tests/golden/comprehensive_material_analysis.template.json",
);

/** The list row of a template: its detail without the inputs and graph. */
export function row(detail: WorkflowDetail): Workflow {
  const workflow: Workflow & Partial<WorkflowDetail> = { ...detail };
  delete workflow.inputs;
  delete workflow.graph;
  return workflow;
}

/** Comprehensive Material Analysis: 5 skill nodes, 3 `order` edges and 4 `data` edges, a DAG. */
export const SEED_DETAIL = JSON.parse(readFileSync(GOLDEN, "utf8")) as WorkflowDetail;
export const SEED = row(SEED_DETAIL);

/** An agent-card template with no runtime and no inputs: one step, no wires, sequential. */
export const OTHER_DETAIL: WorkflowDetail = {
  workflow_id: "patriotic_usa_png",
  name: "Patriotic USA PNG",
  summary: "Renders a patriotic USA image as a PNG artifact.",
  category: "General",
  version: "0.1.0",
  source: "agent_card",
  owner: "artifact-debug-agent",
  complexity: "simple",
  estimated_runtime_seconds: null,
  speedup: 2.0,
  requires_approval: false,
  agent_count: 1,
  checkpoint_count: 0,
  inputs: { required: [], optional: [] },
  graph: {
    workflow_id: "patriotic_usa_png",
    mode: "sequential",
    nodes: [
      {
        node_id: "render_png",
        kind: "skill",
        skill_id: "render_png",
        label: "Render Patriotic PNG",
        agent_name: "artifact-debug-agent",
        is_final: true,
        inputs: [],
      },
    ],
    edges: [],
  },
};
export const OTHER = row(OTHER_DETAIL);
