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

import { useId } from "react";
import { canOpenInPanel } from "@/features/artifacts";
import { artifactContentUrl } from "@/lib/api/client";
import type { ArtifactMeta } from "@/lib/api/types";
import { chatStore } from "./store/chat";
import { formatBytes } from "@/lib/bytes";
import type { UploadLine } from "./store/uploadLines";
import { UploadThumb } from "./UploadThumb";

const ROW = "flex w-full max-w-sm items-center gap-3 rounded-lg border bg-base-200 px-3 py-2.5 text-left";

function metaText(line: UploadLine): string {
  const size = line.sizeBytes === null ? [] : [formatBytes(line.sizeBytes)];
  if (line.status === "saving") return [...size, "saving…"].join(" · ");
  if (line.status === "saved") return ["Uploaded", ...size, "saved ✓"].join(" · ");
  if (line.status === "unknown") return [...size, "status unknown"].join(" · ");
  return [...size, "not saved"].join(" · ");
}

const META_CLASS: Record<UploadLine["status"], string> = {
  saving: "text-content-subtle",
  saved: "text-success-ink",
  not_saved: "text-error",
  unknown: "text-warning-ink",
};

/** The thumbnail or icon, the name and the meta line. Spans only, since a button holds
 * phrasing content only. */
function LineBody({
  line,
  artifact,
  metaId,
}: {
  line: UploadLine;
  artifact: ArtifactMeta | null;
  metaId: string;
}) {
  return (
    <>
      <UploadThumb artifact={artifact} />
      <span className="block min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-base-content">{line.name}</span>
        <span id={metaId} aria-live="polite" className={`mt-0.5 block text-xs ${META_CLASS[line.status]}`}>
          {metaText(line)}
        </span>
      </span>
    </>
  );
}

/** One line per upload. A saved line opens a viewable kind in the Artifacts panel and
 * downloads any other kind; a saving, not-saved or unknown line, or a saved one the
 * catalog lacks, is not interactive. */
function UploadLineRow({ line }: { line: UploadLine }) {
  const metaId = `${useId()}-meta`;
  const artifact = line.status === "saved" ? line.artifact : null;
  const body = <LineBody line={line} artifact={artifact} metaId={metaId} />;

  if (!artifact) {
    const border =
      line.status === "not_saved"
        ? "border-line-error"
        : line.status === "unknown"
          ? "border-line-warning"
          : "border-base-300";
    return <div className={`${ROW} ${border}`}>{body}</div>;
  }

  const interactive = `${ROW} border-base-300 transition-colors hover:border-line-primary hover:bg-base-300`;
  if (canOpenInPanel(artifact)) {
    return (
      <button
        type="button"
        aria-label={`Open ${line.name}`}
        aria-describedby={metaId}
        onClick={() => chatStore.openArtifact(artifact.artifact_id)}
        className={interactive}
      >
        {body}
      </button>
    );
  }
  return (
    <a
      href={artifactContentUrl(artifact)}
      download
      aria-label={`Download ${line.name}`}
      aria-describedby={metaId}
      className={interactive}
    >
      {body}
    </a>
  );
}

/** The upload lines of a user item, right-aligned under its bubble. */
export function UploadLines({ lines }: { lines: UploadLine[] }) {
  if (!lines.length) return null;
  return (
    <div className="flex w-full flex-col items-end gap-2">
      {lines.map((line) => (
        <UploadLineRow key={line.key} line={line} />
      ))}
    </div>
  );
}
