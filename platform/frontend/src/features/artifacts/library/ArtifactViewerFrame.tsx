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

import { Box, Download, File, FileJson, FileText } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/Button";
import { ArtifactViewerBody } from "@/features/artifacts/ArtifactViewerBody";
import { artifactFile, isModel, viewerName } from "./artifactLibrary";
import type { LibraryArtifact } from "./types";

/** The viewer bar's icon by kind (Figma K.1, K.3): a box for 3D, braces for JSON, a page for documents. */
function ViewerIcon({ artifact, size = 14 }: { artifact: LibraryArtifact; size?: number }) {
  const props = {
    "aria-hidden": true,
    size,
    strokeWidth: size > 20 ? 1.5 : 2,
    className: "shrink-0 text-content-muted",
  } as const;
  if (isModel(artifact)) return <Box {...props} />;
  switch (artifact.render_hint) {
    case "json":
      return <FileJson {...props} />;
    case "pdf":
      return <FileText {...props} />;
    default:
      return <File {...props} />;
  }
}

/**
 * The Artifact tab's viewer frame (Figma K.1, K.3): a bar naming the viewer,
 * then the artifact in the same viewer chat and the status panel use. A file
 * with no viewer shows the frame's fallback with Download instead of a blank
 * area; a placeholder with no file behind it says so.
 */
export function ArtifactViewerFrame({ artifact }: { artifact: LibraryArtifact }) {
  const name = viewerName(artifact);
  const file = artifactFile(artifact);
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-base-200"
    >
      <div className="flex min-h-11 items-center gap-2 border-b border-line py-2 pr-2.5 pl-3.5">
        <ViewerIcon artifact={artifact} />
        <h3
          id={headingId}
          className="m-0 min-w-0 flex-1 truncate text-xs leading-4 font-medium text-content-muted"
        >
          {name ?? "No preview"}
        </h3>
      </div>
      {name && file ? (
        <ArtifactViewerBody artifact={artifact} className="h-95 flex-none bg-base-100" />
      ) : (
        <div className="flex h-95 flex-col items-center justify-center gap-2.5 bg-base-100 px-6 text-center">
          <ViewerIcon artifact={artifact} size={40} />
          <p className="m-0 text-[13px] leading-[17px] text-content-subtle">
            {file ? `No viewer for ${file.kind} files yet` : "This file isn't available here yet"}
          </p>
          {file && (
            <Button
              label="Download"
              icon={<Download />}
              outline
              size="sm"
              download={{ href: file.href, filename: artifact.name }}
            />
          )}
        </div>
      )}
    </section>
  );
}
