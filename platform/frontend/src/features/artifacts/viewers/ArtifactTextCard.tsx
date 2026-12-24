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
 * src/features/artifacts/viewers/ArtifactTextCard.tsx
 *
 * The card shared by the inline-text viewers (`CodeElement`, `TableElement`): the
 * bordered shell and header (icon, name, optional badge and extra actions), the copy and
 * download buttons, and the Loading / "Couldn't load this file." / "Empty file" rows.
 * `children` is the body and renders only once the text has loaded and is non-empty.
 * Pair it with `useArtifactText`, which supplies `text` and `loadState`.
 */

import type { ReactNode } from "react";
import { AlertCircle, FileDown, type LucideIcon } from "lucide-react";
import { CopyButton } from "@/components/ui/CopyButton";
import type { LoadState } from "./useArtifactText";

interface ArtifactTextCardProps {
  name: string;
  icon: LucideIcon;
  url: string;
  text: string;
  loadState: LoadState;
  /** Shown beside the name, e.g. a row count. */
  badge?: ReactNode;
  /** Extra header controls, placed before the copy button. */
  actions?: ReactNode;
  children: ReactNode;
}

export function ArtifactTextCard({
  name,
  icon: Icon,
  url,
  text,
  loadState,
  badge,
  actions,
  children,
}: ArtifactTextCardProps) {
  const loaded = loadState === "idle" && text !== "";

  return (
    <div className="border border-base-300 rounded-lg overflow-hidden my-2 bg-base-200 max-w-3xl">
      <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-base-300 bg-fill-hover">
        <p className="m-0 text-sm font-medium text-base-content truncate flex items-center gap-1.5">
          <Icon size={13} className="text-content-subtle shrink-0" />
          {name}
          {badge}
        </p>
        <div className="flex items-center gap-1 shrink-0">
          {loaded && actions}
          {loaded && <CopyButton text={text} ariaLabel="Copy source" tooltipPlacement="bottom" />}
          {url && (
            <a href={url} download={name} className="btn btn-ghost btn-xs" aria-label={`Download ${name}`}>
              <FileDown size={13} />
              Download
            </a>
          )}
        </div>
      </div>

      {loadState === "loading" && (
        <div className="bg-base-100 px-4 py-3 text-sm">
          <span className="text-xs text-content-subtle">Loading…</span>
        </div>
      )}
      {loadState === "error" && (
        <div className="bg-base-100 px-4 py-3 text-sm">
          <span className="text-xs text-error inline-flex items-center gap-1.5">
            <AlertCircle size={13} />
            Couldn't load this file.
          </span>
        </div>
      )}
      {loadState === "idle" && text === "" && (
        <div className="bg-base-100 px-4 py-3 text-sm">
          <span className="text-xs text-content-subtle">Empty file</span>
        </div>
      )}
      {loaded && children}
    </div>
  );
}
