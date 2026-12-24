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
 * Artifact adapter (frontend cutover Step 05).
 *
 * Maps a wire `ArtifactMeta` (backend contract) onto the app's `AnyElement`
 * shape so the existing `ElementRenderer` / `VIEWER_REGISTRY` route it to a viewer
 * with **no changes to the viewers themselves**. This is the seam that replaces the
 * old Chainlit `render_artifacts()` element construction.
 *
 * The backend has already done MIME/json_type/tag/extension dispatch and handed us a
 * `render_hint`; this function turns that hint into an element the classifier
 * (`classifyElement`) will recognize:
 *
 *   - file bytes (image/pdf/ifc/file/unknown) → `element.url` is the artifact's
 *     `content_url` (the content proxy); viewers fetch from there.
 *   - inline structured data (json/thermal) → props built from `json_body`.
 *   - report/reference → dedicated lightweight viewers (markdown / citation card).
 *
 * Notes on two render hints:
 *   - **mesh**: the backend converts Exodus/STL to VTP. An inline `json_body` holding a
 *     renderable manifest mounts the MeshViewer at once; otherwise an artifact with a
 *     `mesh_url` mounts it lazily, fetching its props from there when it comes into
 *     view (LazyMeshProps); with neither, it degrades to a file download rather than
 *     mount a viewer with nothing to show.
 *   - **mermaid**: no agent currently emits mermaid artifacts, and the diagram source
 *     is not a wire field. We extract it best-effort from `json_body`; an empty source
 *     surfaces the viewer's own "no diagram" state.
 */

import { artifactContentUrl } from "@/lib/api/client";
import type { ArtifactMeta } from "@/lib/api/types";
import { languageForArtifact } from "@/lib/highlight/language";
import { delimiterFor } from "@/lib/table/csv";
import type { AnyElement } from "./elements";
import { meshManifestProps } from "./meshManifest";

/** Best-effort mermaid diagram source from an inline body (string or `{diagram|chart|content}`). */
function mermaidSource(body: unknown): string {
  if (typeof body === "string") return body;
  if (body && typeof body === "object") {
    const o = body as Record<string, unknown>;
    for (const key of ["diagram", "chart", "content"]) {
      if (typeof o[key] === "string") return o[key] as string;
    }
  }
  return "";
}

/** Convert one wire artifact into a viewer-ready element. */
export function artifactToElement(artifact: ArtifactMeta): AnyElement {
  const element = buildElement(artifact);
  // Stamp the unique artifact id into props: `dedupeElements` keys an element on
  // `props.artifact_id` first (then the artifact URL, never the display name), so every
  // artifact stays distinct and a repeat delivery of the same artifact collapses. It is
  // set after the spread, so it wins over any `artifact_id` a manifest carries.
  element.props = { ...(element.props ?? {}), artifact_id: artifact.artifact_id };
  return element;
}

function buildElement(artifact: ArtifactMeta): AnyElement {
  const url = artifactContentUrl(artifact);
  const name = artifact.name || artifact.artifact_id;
  const base = { id: artifact.artifact_id, name };

  switch (artifact.render_hint) {
    case "image":
      return { ...base, type: "image", mime: artifact.mime_type ?? undefined, url };

    case "pdf":
      return { ...base, type: "pdf", url };

    case "ifc":
      // IFCViewer loads the raw .ifc in-browser (ThatOpen) from a URL; the content
      // proxy resolves the staged file:// upload and streams it inline.
      return {
        ...base,
        type: "custom",
        name: "IFCViewer",
        url,
        props: { fileUrl: url, filename: artifact.name || "model.ifc" },
      };

    case "cad":
      return {
        ...base,
        type: "custom",
        name: "CadViewer",
        url,
        props: {
          fileUrl: url,
          // The viewer names a nameless file itself; only a real name may give the format.
          filename: artifact.name || undefined,
          mimeType: artifact.mime_type ?? null,
          uri: artifact.uri ?? null,
        },
      };

    case "mesh": {
      const manifest = meshManifestProps(artifact.json_body);
      if (manifest) {
        return {
          ...base,
          type: "custom",
          name: "MeshViewer",
          props: { ...manifest, title: artifact.name || "Mesh Viewer" },
        };
      }
      // No inline manifest, but the backend converts on request: mount the viewer
      // and let it fetch `meshUrl` when it scrolls into view.
      if (artifact.mesh_url) {
        return {
          ...base,
          type: "custom",
          name: "MeshViewer",
          url,
          props: { meshUrl: artifact.mesh_url, downloadUrl: url, title: artifact.name || "Mesh Viewer" },
        };
      }
      // Neither → offer the raw file for download.
      return { ...base, type: "file", url, props: { description: artifact.description } };
    }

    case "mermaid":
      return {
        ...base,
        type: "custom",
        name: "MermaidViewer",
        props: { diagram: mermaidSource(artifact.json_body), title: artifact.name },
      };

    case "json":
      return {
        ...base,
        type: "custom",
        name: "CollapsibleJson",
        // Inline body when present; otherwise JSONViewer fetches the JSON from `url`.
        props: { data: artifact.json_body, name: artifact.name, url },
      };

    case "thermal":
      return {
        ...base,
        type: "custom",
        name: "ThermalAnalysisViewer",
        props: {
          name: artifact.name || "thermal_analysis",
          description: artifact.description,
          analysis: artifact.json_body ?? {},
        },
      };

    case "report":
      return {
        ...base,
        type: "custom",
        name: "ReportViewer",
        // Inline body when present; otherwise ReportElement fetches markdown from `url`.
        props: {
          markdown: typeof artifact.json_body === "string" ? artifact.json_body : "",
          title: artifact.name,
          url,
        },
      };

    case "code":
      return {
        ...base,
        type: "custom",
        name: "CodeViewer",
        // Inline body when present; otherwise CodeElement fetches source from `url`.
        props: {
          source: typeof artifact.json_body === "string" ? artifact.json_body : "",
          title: artifact.name,
          url,
          language: languageForArtifact(artifact),
        },
      };

    case "html":
      return {
        ...base,
        type: "custom",
        name: "HtmlViewer",
        // Inline body when present; otherwise HtmlViewerElement fetches the page from `url`.
        props: {
          source: typeof artifact.json_body === "string" ? artifact.json_body : "",
          title: artifact.name,
          url,
        },
      };

    case "table":
      return {
        ...base,
        type: "custom",
        name: "TableViewer",
        // Inline body when present; otherwise TableElement fetches the text from `url`.
        props: {
          source: typeof artifact.json_body === "string" ? artifact.json_body : "",
          title: artifact.name,
          url,
          // Only TSV is known up front; CSV-ish delimiters are detected from the content.
          delimiter: delimiterFor(artifact.name, artifact.mime_type),
        },
      };

    case "reference":
      return {
        ...base,
        type: "custom",
        name: "ReferenceViewer",
        props: {
          citation: artifact.citation ?? null,
          uri: artifact.uri ?? null,
          name: artifact.name,
          description: artifact.description,
        },
      };

    case "file":
    case "unknown":
    default:
      return { ...base, type: "file", url, props: { description: artifact.description } };
  }
}

/** Convert a turn's artifacts into viewer elements for `ElementList`. */
export function artifactsToElements(artifacts: ArtifactMeta[]): AnyElement[] {
  return artifacts.map(artifactToElement);
}

/** True when the producer asked for the artifact to appear only in the side panel. */
export function isPanelOnly(artifact: Pick<ArtifactMeta, "display">): boolean {
  return artifact.display === "panel";
}

/** Render hints with an in-panel viewer; others open the raw file in a tab. */
const PANEL_VIEWABLE = new Set(["code", "report", "json", "table", "image", "pdf", "html", "cad"]);

/** True when the artifact's `render_hint` has a viewer in the side panel. */
export function canOpenInPanel(artifact: ArtifactMeta): boolean {
  return PANEL_VIEWABLE.has(artifact.render_hint);
}

/** The artifacts a message renders in its body: everything not panel-only. */
export function inlineArtifacts(artifacts: ArtifactMeta[]): ArtifactMeta[] {
  return artifacts.filter((artifact) => !isPanelOnly(artifact));
}
