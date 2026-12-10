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
 * Fetches a mesh artifact's viewer props from `meshUrl` once the viewer comes near the
 * viewport, then renders `children` with them.
 *
 * The backend converts the Exodus/STL source on that first request, which can take
 * seconds, so this shows progress meanwhile; on failure it shows the reason, a retry
 * and a link to the raw file. A mesh far down a long conversation never converts until
 * someone scrolls to it.
 */

import { useRef, useState, type ReactNode } from "react";
import { meshManifestProps } from "@/features/artifacts/meshManifest";
import { Button, buttonClassName } from "@/components/ui/Button";
import { meshApi, meshFailureMessage, useGetMeshPropsQuery } from "./meshApi";
import { MeshCrashBoundary } from "./MeshCrashBoundary";
import { useNearViewport } from "./useNearViewport";

type Props = {
  meshUrl: string;
  downloadUrl?: string;
  title: string;
  height: string;
  children: (props: Record<string, unknown>) => ReactNode;
};

type State =
  | { kind: "waiting" }
  | { kind: "loading" }
  | { kind: "ready"; props: Record<string, unknown> }
  | { kind: "failed"; message: string };

export function LazyMeshProps({ meshUrl, downloadUrl, title, height, children }: Props) {
  const placeholderRef = useRef<HTMLDivElement>(null);
  const inView = useNearViewport(placeholderRef);
  // The observer's root is the page viewport while the chat scrolls in its own
  // container (until 5d passes that container), so a visible viewer can still be
  // "waiting": the user can start it themselves.
  const [requested, setRequested] = useState(false);
  // Props already in the cache (a remount) show at once, without waiting to be near.
  const cached = meshApi.endpoints.getMeshProps.useQueryState(meshUrl).isSuccess;
  const query = useGetMeshPropsQuery(meshUrl, { skip: !(inView || requested || cached) });
  const state = stateOf(query);

  const download = downloadUrl && (
    <a className={buttonClassName({ variant: "ghost", size: "xs" })} href={downloadUrl} download>
      Download original file
    </a>
  );

  if (state.kind === "ready") {
    return (
      <MeshCrashBoundary
        fallback={
          <div className="my-2 flex w-full flex-col items-center gap-2 rounded-lg border border-base-300 p-4 text-sm">
            <span role="alert" className="text-error-text">
              The mesh viewer crashed.
            </span>
            {download}
          </div>
        }
      >
        {children(state.props)}
      </MeshCrashBoundary>
    );
  }

  return (
    <div
      ref={placeholderRef}
      className="my-2 flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-base-300 bg-base-200/40 p-4 text-sm"
      style={{ minHeight: height }}
      aria-busy={state.kind === "loading"}
    >
      <span className="font-medium text-base-content">{title}</span>
      {state.kind === "failed" && (
        <>
          <span role="alert" className="text-error-text">
            {state.message}
          </span>
          <span className="flex gap-2">
            <Button label="Retry" size="xs" outline onClick={() => void query.refetch()} />
            {download}
          </span>
          {downloadUrl && (
            <span className="text-xs text-base-content/50">
              The original file opens in a mesh tool such as ParaView.
            </span>
          )}
        </>
      )}
      {state.kind === "loading" && (
        <span className="flex items-center gap-2 text-base-content/60">
          <span className="loading loading-spinner loading-xs" />
          Preparing mesh… the first view can take a minute.
        </span>
      )}
      {state.kind === "waiting" && (
        <Button label="Load mesh" size="xs" outline onClick={() => setRequested(true)} />
      )}
    </div>
  );
}

/** The placeholder's state from the query's. A 2xx body the viewer can't render (an
 * error page parsed as JSON, an empty object) is a failure, so Retry stays offered. */
function stateOf(query: ReturnType<typeof useGetMeshPropsQuery>): State {
  if (query.isFetching) return { kind: "loading" };
  if (query.isError) return { kind: "failed", message: meshFailureMessage(query.error) };
  if (query.data === undefined) return { kind: "waiting" };
  const props = meshManifestProps(query.data);
  return props ? { kind: "ready", props } : { kind: "failed", message: "The server returned no mesh data." };
}
