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

import type { ArtifactMeta } from "@/lib/api/types";
import { artifactToElement } from "./artifactAdapter";
import { ElementList } from "./ElementRenderer";

/**
 * One artifact in its viewer, filling its container: the status panel's viewer
 * and the Artifacts page's viewer frame. The viewer's own card border and
 * rounding are dropped, its body fills and scrolls, and the inline height caps
 * some viewers carry for chat are lifted.
 */
export function ArtifactViewerBody({
  artifact,
  className = "",
}: {
  artifact: ArtifactMeta;
  /** Layout only, e.g. a top border where the viewer meets a toolbar. */
  className?: string;
}) {
  return (
    <div
      className={[
        "flex min-h-0 flex-1 flex-col overflow-hidden",
        // ElementList's wrapper, then the viewer's card: fill the panel.
        "[&>div]:m-0 [&>div]:flex [&>div]:min-h-0 [&>div]:flex-1 [&>div]:flex-col",
        "[&>div>*]:m-0 [&>div>*]:flex [&>div>*]:min-h-0 [&>div>*]:flex-1 [&>div>*]:flex-col",
        "[&>div>*]:max-w-none [&>div>*]:rounded-none [&>div>*]:border-0",
        // The viewer's body (everything after its header row) fills and scrolls,
        // and a code block's background fills it too.
        "[&>div>*>*:last-child]:min-h-0 [&>div>*>*:last-child]:flex-1 [&>div>*>*:last-child]:overflow-auto",
        "[&_pre]:flex [&_pre]:flex-col [&_pre>code]:flex-1",
        // Inline height caps (code and table max-h-96, image 70vh, PDF 600px), and
        // the 3D viewers' own inline heights (IFC 560px, mesh 450px).
        "[&_[class*=max-h-]]:max-h-none [&_iframe]:h-full [&_[style*=height]]:h-full!",
        className,
      ].join(" ")}
    >
      <ElementList elements={[artifactToElement(artifact)]} />
    </div>
  );
}
