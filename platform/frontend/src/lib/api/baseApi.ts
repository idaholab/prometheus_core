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
 * The one RTK Query API for server data. Each feature adds its own endpoints
 * with `baseApi.injectEndpoints` from its own folder (see `features/admin/adminApi.ts`),
 * so this file stays the same as features are added.
 *
 * Requests go to the same `/api` base with the same session cookie as
 * `client.ts`. A 401 from any query or mutation means the session is gone:
 * the handler registered with `onUnauthorized` (App sends the user to Login)
 * runs, the same place a lost session already ends up. A 401 for a request
 * sent before the session ended (`newSessionEpoch`) is that old session's
 * answer, so it never ends the next one.
 */
import { createApi, fetchBaseQuery, type BaseQueryFn, type FetchArgs } from "@reduxjs/toolkit/query/react";

/** An API error as screens see it: the HTTP status (or "network", or "timeout" for a
 * request given a `timeout` that ran out) and the backend's message. */
export interface ApiQueryError {
  status: number | "network" | "timeout";
  message: string;
}

/** The message of a failed request (an `ApiQueryError`, or an `Error`), or `fallback`. */
export function apiErrorMessage(error: unknown, fallback: string): string {
  const message = (error as Partial<ApiQueryError> | undefined)?.message;
  return typeof message === "string" && message ? message : fallback;
}

// The page's own origin, so requests go to the same /api as client.ts. Spelled
// out because fetchBaseQuery builds a Request, which needs an absolute URL
// outside a browser (tests).
const rawBaseQuery = fetchBaseQuery({
  baseUrl: new URL("/api", globalThis.location?.origin ?? "http://localhost").href,
  credentials: "include",
});

let unauthorizedHandler: (() => void) | null = null;

/** Register what happens when a request comes back 401. App wires it to Login; tests pass a spy. */
export function onUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

/** Counts session ends; each request notes it when sent. */
let sessionEpoch = 0;

/**
 * Mark the session as ended (`endSession`). A request sent before this whose 401
 * answers after it still returns its error, but no longer runs `onUnauthorized`:
 * the session it was sent in is already gone, and the handler would end the next one.
 */
export function newSessionEpoch(): void {
  sessionEpoch += 1;
}

/** The backend's `detail` message, or a generic one if the body has none. */
function messageFrom(data: unknown, fallback: string): string {
  if (data && typeof data === "object" && "detail" in data && typeof data.detail === "string") {
    return data.detail;
  }
  return fallback;
}

/** `fetchBaseQuery`, with errors turned into `ApiQueryError` and a 401 handed to
 * `onUnauthorized` when no session end happened while the request was out. */
export const baseQuery: BaseQueryFn<string | FetchArgs, unknown, ApiQueryError> = async (
  args,
  api,
  extraOptions,
) => {
  const sentIn = sessionEpoch;
  const result = await rawBaseQuery(args, api, extraOptions);
  if (!result.error) return { data: result.data, meta: result.meta };

  // A body that isn't JSON (an HTML error page from nginx or a proxy) comes back
  // as PARSING_ERROR, with the real HTTP status in originalStatus.
  const { error } = result;
  const status = error.status === "PARSING_ERROR" ? error.originalStatus : error.status;
  if (status === 401 && sentIn === sessionEpoch) unauthorizedHandler?.();
  if (typeof status === "number") {
    return { error: { status, message: messageFrom(error.data, `Request failed (${status})`) } };
  }
  if (status === "TIMEOUT_ERROR")
    return { error: { status: "timeout", message: "The server took too long to answer" } };
  return { error: { status: "network", message: "The server is unreachable" } };
};

export const baseApi = createApi({
  reducerPath: "api",
  baseQuery,
  // Each feature lists the tags its endpoints use when it injects them
  tagTypes: ["AdminUser", "SigningKey", "OidcProvider", "Workflows", "Conversation", "Interaction"],
  endpoints: () => ({}),
});
