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

import { Download, MessageSquare, Terminal } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/StatusPill";
import { formatBytes } from "@/lib/bytes";
import { artifactFile, createdText, kindLabel, reviewPill } from "./artifactLibrary";
import type { LibraryArtifact } from "./types";

/**
 * A label and value pair in the header's meta row: same size and baseline
 * (mono label, medium value), the definition named by its term.
 */
function Meta({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex items-baseline gap-1.5 text-xs leading-4">
      <dt id={id} className="font-mono text-xs leading-4 uppercase text-content-subtle">
        {label}
      </dt>
      <dd aria-labelledby={id} className="m-0 text-xs leading-4 font-medium text-base-content">
        {children}
      </dd>
    </div>
  );
}

/**
 * The selected artifact's header (Figma K.1): its ID, kind and size, the file
 * name, who and what produced it, and its actions: Open conversation and View
 * job for a job's output, and Download whenever there's a file. Its review
 * status pill sits top right. The tabs sit under it, in ArtifactTabs.
 */
export function ArtifactHeader({
  artifact,
  paths,
  focusOnOpenRef,
}: {
  artifact: LibraryArtifact;
  /** Where Open conversation and View job go. */
  paths: { conversation: string; jobsConsole: string };
  /** When set, the header focuses its heading as the artifact opens and clears it: a lineage
   * link's button is gone once its artifact opens, so focus goes to the artifact it opened. */
  focusOnOpenRef?: { current: boolean };
}) {
  const { origin } = artifact;
  const file = artifactFile(artifact);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!focusOnOpenRef?.current) return;
    focusOnOpenRef.current = false;
    heading.current?.focus();
  }, [artifact.artifact_id, focusOnOpenRef]);

  return (
    <header className="flex flex-col gap-2.5">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-mono text-[11px] text-content-muted">
            {artifact.artifact_id} · {kindLabel(artifact)} · {formatBytes(artifact.size_bytes)}
          </span>
          <h2
            ref={heading}
            tabIndex={-1}
            className="m-0 text-lg font-bold wrap-break-word text-base-content outline-none"
          >
            {artifact.name}
          </h2>
        </div>
        <StatusPill {...reviewPill(artifact.review)} />
      </div>
      <dl className="m-0 flex flex-wrap gap-x-5 gap-y-1.5">
        {origin.kind === "job" ? (
          <>
            <Meta label="Produced by">{origin.agent}</Meta>
            <Meta label="Job">{origin.jobId}</Meta>
            <Meta label="Started by">{artifact.started_by}</Meta>
          </>
        ) : (
          <Meta label="Uploaded by">{origin.by}</Meta>
        )}
        <Meta label="Created">{createdText(artifact.created_at)}</Meta>
      </dl>
      {(origin.kind === "job" || file) && (
        <div className="flex flex-wrap items-center gap-2">
          {origin.kind === "job" && (
            <>
              <Button
                label="Open conversation"
                size="sm"
                outline
                icon={<MessageSquare />}
                navTo={paths.conversation}
              />
              <Button label="View job" size="sm" outline icon={<Terminal />} navTo={paths.jobsConsole} />
            </>
          )}
          {file && (
            <Button
              label="Download"
              size="sm"
              outline
              icon={<Download />}
              download={{ href: file.href, filename: artifact.name }}
              className="ml-auto"
            />
          )}
        </div>
      )}
    </header>
  );
}
