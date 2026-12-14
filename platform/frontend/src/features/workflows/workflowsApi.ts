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

/**
 * The workflow library's templates through RTK Query, cached under the
 * "Workflows" tag. Mirrors `backend/app/routers/workflows.py` (session cookie,
 * any role). `GET /workflows/{id}` answers 404 "Workflow not found" and 503
 * "Workflow library is unavailable"; both reach screens as `ApiQueryError`.
 */
import { baseApi } from "@/lib/api/baseApi";
import type { WorkflowDetail, WorkflowListResponse } from "@/lib/api/types";

/**
 * How old, in seconds, a cached template list or template detail can be when
 * the Workflow Console mounts or selects a template before it is fetched
 * again. Coming back to the console, or to a template already loaded, shows
 * the cached data at once and refreshes it once it's this old.
 */
export const WORKFLOWS_MAX_AGE_SECONDS = 30;

// The "Workflows" tag is for future mutations to invalidate; nothing invalidates it yet.
export const workflowsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    listWorkflows: build.query<WorkflowListResponse, void>({
      query: () => "/workflows",
      providesTags: ["Workflows"],
    }),
    getWorkflow: build.query<WorkflowDetail, string>({
      query: (id) => `/workflows/${encodeURIComponent(id)}`,
      providesTags: ["Workflows"],
    }),
  }),
});

export const { useListWorkflowsQuery, useGetWorkflowQuery } = workflowsApi;
