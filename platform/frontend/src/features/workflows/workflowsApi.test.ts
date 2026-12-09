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

/* `listWorkflows` and `getWorkflow` MUST GET `/api/workflows` and `/api/workflows/{id}` (id URL-encoded). */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createAppStore } from "@/lib/api/store";
import { workflowsApi } from "./workflowsApi.ts";

const fetchMock = vi.fn<typeof fetch>();

/** Answer every request with `body` as JSON (200). */
function answerAll(body: unknown) {
  fetchMock.mockImplementation(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }),
    ),
  );
}

/** "METHOD /path" of the one request sent. */
function onlyRequest(): string {
  expect(fetchMock).toHaveBeenCalledOnce();
  const request = fetchMock.mock.calls[0][0] as Request;
  return `${request.method} ${new URL(request.url).pathname}`;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("workflow_api_client", () => {
  test("listWorkflows GETs /api/workflows", async () => {
    answerAll({ available: true, workflows: [] });
    await createAppStore().dispatch(workflowsApi.endpoints.listWorkflows.initiate());
    expect(onlyRequest()).toBe("GET /api/workflows");
  });

  test("getWorkflow GETs the URL-encoded /api/workflows/{id}", async () => {
    answerAll({});
    await createAppStore().dispatch(workflowsApi.endpoints.getWorkflow.initiate("a b/c"));
    expect(onlyRequest()).toBe("GET /api/workflows/a%20b%2Fc");
  });
});
