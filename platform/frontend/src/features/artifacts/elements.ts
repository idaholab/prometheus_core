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
 * Classifies `AnyElement` objects and holds the viewer registry.
 *
 * Elements now come from the artifact adapter (`artifactAdapter.ts`), which maps the
 * backend's `render_hint` onto the `AnyElement` shape this classifier recognizes —
 * no more Chainlit `IElement` payloads.
 *
 * ADDING A VIEWER
 * ───────────────
 * 1. Import your component below
 * 2. Swap null → YourComponent in VIEWER_REGISTRY
 * Done. ElementRenderer handles the rest.
 */

import { lazy, type ComponentType } from "react";
import { normalizeMime } from "@/lib/mime";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ElementKind =
  | "pdf"
  | "file"
  | "image"
  | "json" // CollapsibleJson custom element
  | "suggestions" // FollowUpSuggestions custom element
  | "plan_viewer" // PlanViewer custom element
  | "ifc" // IFCViewer custom element
  | "cad" // CadViewer custom element (STEP, IGES, BREP)
  | "mesh" // MeshViewer custom element — shared by Exodus and STL
  | "mermaid" // Mermaid custom element
  | "thermal" // ThermalAnalysisViewer custom element
  | "report" // markdown report rendered inline (render_hint === "report")
  | "code" // plain source text, e.g. YAML (render_hint === "code")
  | "html" // self-contained HTML page in a sandboxed frame (render_hint === "html")
  | "table" // CSV / TSV sortable table (render_hint === "table")
  | "reference" // citation card (render_hint === "reference")
  | "unknown";

// Standalone element shape. Previously `IElement & {…}` from @chainlit/react-client;
// now that every element is produced by the artifact adapter (artifactAdapter.ts)
// rather than a Chainlit socket payload, the type-only Chainlit coupling is gone.
export interface AnyElement {
  id?: string;
  type: string;
  name?: string;
  url?: string;
  path?: string;
  mime?: string;
  display?: string;
  forId?: string;
  props?: Record<string, unknown>;
}

export interface ViewerProps {
  element: AnyElement;
  onSend?: (text: string) => void;
}

export type ViewerComponent = ComponentType<ViewerProps>;

// ---------------------------------------------------------------------------
// Classifier
// ---------------------------------------------------------------------------

// gif/webp included so a backend `image` render_hint isn't downgraded to a download
// when the classifier reaches an image via MIME/extension (frontend note A-8); the
// set mirrors the backend's _IMAGE_MIMETYPES in services/artifacts.py.
const IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
]);

const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"];

function isImageFile(el: AnyElement): boolean {
  const mime = normalizeMime(el.mime);
  if (IMAGE_MIME_TYPES.has(mime)) return true;

  const name = (el.name ?? el.path ?? el.url ?? "").toLowerCase();
  return IMAGE_EXTENSIONS.some((ext) => name.endsWith(ext));
}

export function classifyElement(el: AnyElement): ElementKind {
  const type = el.type ?? "";

  if (type === "custom") {
    switch (el.name) {
      case "IFCViewer":
        return "ifc";
      case "CadViewer":
        return "cad";
      // Confirmed: backend emits this custom element as "MeshViewer" for BOTH
      // Exodus and STL artifacts (components/stl_integration.py /
      // exodus_integration.py — both route through MeshDataset.to_chainlit_element()
      // using the shared COMPONENT_NAME="MeshViewer"). There is no separate
      // "ExodusViewer" name on the wire.
      case "MeshViewer":
        return "mesh";
      case "CollapsibleJson":
        return "json";
      case "FollowUpSuggestions":
        return "suggestions";
      case "PlanViewer":
        return "plan_viewer";
      case "MermaidViewer":
        return "mermaid";
      // Backend COMPONENT_NAME is "ThermalAnalysisViewer", not "ThermalAnalysis"
      // (see prometheus.thermal_analysis.result.v1 plugin __init__.py).
      case "ThermalAnalysisViewer":
        return "thermal";
      case "ReportViewer":
        return "report";
      case "CodeViewer":
        return "code";
      case "HtmlViewer":
        return "html";
      case "TableViewer":
        return "table";
      case "ReferenceViewer":
        return "reference";
      case "SVGViewer":
        return "image";
      default:
        return "unknown";
    }
  }

  if (type === "pdf") return "pdf";
  if (type === "file") return isImageFile(el) ? "image" : "file";
  if (type === "image") return "image";

  return "unknown";
}

// ---------------------------------------------------------------------------
// Registry — swap null → component as you build each viewer
// ---------------------------------------------------------------------------

// The IFC and mesh viewers load on demand, in dev and in production: their
// libraries (web-ifc, three and @thatopen/* for IFC, @kitware/vtk.js for meshes,
// ~38 MB unminified in dev) are fetched only when the first IFC model or mesh
// renders, not on every page. ElementRenderer wraps every viewer in <Suspense>.
//
// In dev they used to be eager (a top-level await of the same import()), because
// a hot reload that re-ran this module made the lazy() wrapper new, the IFC
// viewer re-suspended and remounted, and ThatOpen's worker didn't re-initialize
// mid-session, leaving it on "Loading…". Editing a viewer file no longer re-runs
// this module: each viewer module only exports components, so React Fast Refresh
// updates it in place and the resolved lazy() stays (checked in the viewer
// playground, PPLT-565). Editing this file itself still remounts the open viewers.
//
// When they were eager, the dev server's first page waited for ~38 MB it
// rarely needs: 7.3 s on a cold cache, 3.3 s on demand (PPLT-565).
// vite.config.ts lists the viewers' libraries in optimizeDeps.include, so
// opening the first model doesn't make Vite bundle again and reload the page.
const IFCViewerElement = lazy(() => import("./viewers/ifc/IFCViewerElement"));
// Lazy for the same reason: occt-import-js and three load only when the first CAD model renders.
const CadViewerElement = lazy(() => import("./viewers/cad/CadViewerElement"));
// Shared by STL and Exodus (both emit COMPONENT_NAME="MeshViewer" — see
// classifyElement above). Known pipeline limitations, not blockers to
// shipping: the manifest's `representation` field ("surface" | "volume") is
// never read, so everything renders as surface polydata; and block
// visibility can't be toggled post-load since block selection happens once,
// backend-side, at VTP conversion time (no per-cell block ID in the VTP
// output). Both require a backend/pipeline change to fix, not a frontend one.
const MeshViewerElement = lazy(() => import("./viewers/mesh/MeshViewerElement"));
// Lazy — the mermaid npm package plus its parser (~500KB+) shouldn't sit in
// the main chunk when most sessions won't render a diagram. Its render is
// stateless per call, so re-suspending on a hot reload is harmless.
const MermaidElement = lazy(() => import("./viewers/MermaidElement"));
// Lazy so highlight.js and its grammars load only when a code artifact is shown.
const CodeElement = lazy(() => import("./viewers/CodeElement"));
import { PdfViewerElement } from "./viewers/PdfViewerElement";
import { FileDownloadElement } from "./viewers/FileDownloadElement";
import { ImageViewerElement } from "./viewers/ImageViewerElement";
import { JSONViewer } from "./viewers/JSONViewer";
import { FollowUpSuggestionsElement } from "./viewers/FollowUpSuggestionsElement";
import { PlanViewerElement } from "./viewers/PlanViewerElement";
import { ThermalAnalysisElement } from "./viewers/ThermalAnalysisElement";
import { ReportElement } from "./viewers/ReportElement";
import { TableElement } from "./viewers/TableElement";
import { ReferenceElement } from "./viewers/ReferenceElement";
import { HtmlViewerElement } from "./viewers/HtmlViewerElement";

export const VIEWER_REGISTRY: Partial<Record<ElementKind, ViewerComponent | null>> = {
  ifc: IFCViewerElement,
  cad: CadViewerElement,
  mesh: MeshViewerElement, // wired and live — see notes above
  pdf: PdfViewerElement,
  file: FileDownloadElement,
  image: ImageViewerElement,
  json: JSONViewer,
  suggestions: FollowUpSuggestionsElement,
  plan_viewer: PlanViewerElement,
  mermaid: MermaidElement,
  thermal: ThermalAnalysisElement,
  report: ReportElement,
  code: CodeElement,
  html: HtmlViewerElement,
  table: TableElement,
  reference: ReferenceElement,
  unknown: null,
};
