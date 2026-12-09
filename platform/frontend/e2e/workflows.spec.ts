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

/* The Workflow Console's graph in a real browser, which jsdom cannot draw: the
 * planner shows every wire of the seed template by its edge id, its order
 * wires dotted and its data wires solid. The template is the client-agent's
 * golden output, which the backend tests validate as a WorkflowDetail. */
import type { Page } from "@playwright/test";
import golden from "../../agents/client-agent/tests/golden/comprehensive_material_analysis.template.json" with { type: "json" };
import type { User, Workflow, WorkflowDetail, WorkflowListResponse } from "../src/lib/api/types";
import { expect, stubSignedInApp, test, type ErrorBody } from "./fixtures";

const USER: User = { identifier: "someone", role: "user", provider: "local" };

// A JSON import types each string as string, so the cast narrows the enum
// fields; backend/tests/test_workflows.py validates the file as a WorkflowDetail.
const SEED = golden as WorkflowDetail;

/** A list row: the detail without its inputs and graph. */
function row(detail: WorkflowDetail): Workflow {
  const workflow: Workflow & Partial<WorkflowDetail> = { ...detail };
  delete workflow.inputs;
  delete workflow.graph;
  return workflow;
}

/** The workflow library: the list of `templates`, and each one's detail by id. */
async function stubWorkflows(page: Page, templates: WorkflowDetail[]) {
  await page.route("/api/workflows", (route) =>
    route.fulfill({
      json: { available: true, workflows: templates.map(row) } satisfies WorkflowListResponse,
    }),
  );
  await page.route("/api/workflows/*", (route) => {
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop() ?? "");
    const detail = templates.find((t) => t.workflow_id === id);
    return detail
      ? route.fulfill({ json: detail satisfies WorkflowDetail })
      : route.fulfill({ status: 404, json: { detail: "Workflow not found" } satisfies ErrorBody });
  });
}

const graph = (page: Page) => page.locator(".react-flow");

test("the seed plan draws every wire by its edge id, its order wires dotted and its data wires solid", async ({
  page,
}) => {
  await stubSignedInApp(page);
  await page.route("/api/auth/me", (route) => route.fulfill({ json: USER }));
  await stubWorkflows(page, [SEED]);
  await page.goto("/workflows");
  await expect(page.getByRole("button", { name: "Approve & Execute Pipeline" })).toBeVisible();
  await expect(page.getByText("Orchestrator: Active | Mode: DAG")).toBeVisible();
  await expect(page.getByText("context.operating_hours (optional)")).toBeVisible();

  const edges = graph(page).locator(".react-flow__edge");
  await expect(graph(page).locator(".react-flow__node")).toHaveCount(SEED.graph.nodes.length);
  await expect(edges).toHaveCount(SEED.graph.edges.length);
  const drawnIds = await edges.evaluateAll((els) => els.map((el) => el.getAttribute("data-id")));
  expect([...drawnIds].sort()).toEqual(SEED.graph.edges.map((e) => e.edge_id).sort());

  // wireStyle draws an order wire dotted (stroke-dasharray "2 4") and a data wire with no dash.
  for (const edge of SEED.graph.edges) {
    const dash = await page
      .getByTestId(`rf__edge-${edge.edge_id}`)
      .locator("path.react-flow__edge-path")
      .evaluate((path) => getComputedStyle(path).strokeDasharray);
    if (edge.kind === "order") expect(dash, edge.edge_id).toBe("2px, 4px");
    else expect(dash, edge.edge_id).toBe("none");
  }
  expect(SEED.graph.edges.filter((e) => e.kind === "order")).toHaveLength(3);
});
