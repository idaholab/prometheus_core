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
 * A mesh artifact's viewer props through RTK Query, fetched from the `mesh_url` the
 * backend handed out. The backend converts the Exodus/STL source on the first request.
 */
import { baseApi, type ApiQueryError } from "@/lib/api/baseApi";

/** How long to wait for the backend before offering Retry. It converts on the first
 * request (up to two minutes per conversion, after any queue), so this is generous. */
export const MESH_FETCH_TIMEOUT_MS = 5 * 60 * 1000;

/** How long, in seconds, fetched props stay cached once no viewer shows them, so a
 * remount (a conversation switch, a re-key, fullscreen) shows the viewer at once. The
 * props of a mesh_url never change; the cache is emptied when the session ends. */
const KEEP_FOR_SECONDS = 60 * 60;

export const meshApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getMeshProps: build.query<Record<string, unknown>, string>({
      // `mesh_url` is a full backend path (/api/conversations/…/mesh). As an absolute
      // URL it is fetched as given, without the base's /api in front of it again.
      query: (meshUrl) => ({
        url: new URL(meshUrl, globalThis.location?.origin ?? "http://localhost").href,
        timeout: MESH_FETCH_TIMEOUT_MS,
      }),
      keepUnusedDataFor: KEEP_FOR_SECONDS,
    }),
  }),
});

export const { useGetMeshPropsQuery } = meshApi;

/** What a failed fetch tells the user: the backend's reason for a conversion failure,
 * and plain words for everything else. A 401 never gets here as a message to read: it
 * already sent the user to Login. */
export function meshFailureMessage(error: unknown): string {
  const { status, message } = (error ?? {}) as Partial<ApiQueryError>;
  if (status === "timeout") return "Preparing the mesh took too long. Try again, or download the file.";
  if (status === 422 && message) return message;
  return "The mesh couldn't be prepared. Try again, or download the file.";
}
