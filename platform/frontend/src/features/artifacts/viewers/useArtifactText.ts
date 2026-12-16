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
 * src/features/artifacts/viewers/useArtifactText.ts
 *
 * Shared text loading for the inline-text viewers (`CodeElement`, `TableElement`,
 * `ReportElement`, `JSONViewer`): use the inline `source` when the element carries one, otherwise
 * fetch the body from the artifact content proxy (the artifact's `content_url`)
 * with the session cookie. A fetch failure surfaces as `loadState === "error"` so the
 * viewer can degrade to a "couldn't load" line (the download link still works) instead
 * of dropping the artifact.
 */

import { useEffect, useState } from "react";

export type LoadState = "idle" | "loading" | "error";

interface Fetched {
  url: string;
  body: string;
  failed: boolean;
}

export function useArtifactText(source: string, url: string): { text: string; loadState: LoadState } {
  // The last fetch that finished, with the url it was for. A url with no result
  // yet is loading, worked out below rather than set from the effect.
  const [fetched, setFetched] = useState<Fetched | null>(null);

  useEffect(() => {
    if (source || !url) return;
    // Aborted on cleanup, so StrictMode's second mount in dev fetches it once
    const controller = new AbortController();
    fetch(url, { credentials: "include", signal: controller.signal })
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((body) => setFetched({ url, body, failed: false }))
      .catch(() => {
        if (!controller.signal.aborted) setFetched((prev) => ({ url, body: prev?.body ?? "", failed: true }));
      });
    return () => controller.abort();
  }, [source, url]);

  if (source || !url) return { text: source, loadState: "idle" };
  // While a new url loads, the previous body stays on screen, as before
  const text = fetched?.body ?? "";
  if (fetched?.url !== url) return { text, loadState: "loading" };
  return { text, loadState: fetched.failed ? "error" : "idle" };
}
