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
 * Renders the `CadViewer` element: a STEP, IGES or BREP file drawn in a three.js
 * scene, with its part tree and a camera toolbar. The adapter gives it
 *   { fileUrl, filename, mimeType, uri }
 * (artifactAdapter.ts). The file is sized by its GET's headers, so a large one
 * asks before its body is downloaded (the artifact routes answer no HEAD); then
 * it is fetched and read in a worker.
 */
import { useEffect, useId, useRef, useState } from "react";
import type { ViewerProps } from "@/features/artifacts/elements";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { useTheme, type Theme } from "@/lib/useTheme";
import { useNearViewport } from "@/features/artifacts/viewers/mesh/useNearViewport";
import { CadParseTimeoutError, cadFormatOf, type CadFormat, type CadModel } from "./cadModel";
import { occtLoader } from "./occtLoader";
import { CadScene } from "./CadScene";
import { CadToolbar } from "./CadToolbar";
import { PartTree } from "./PartTree";

type CadProps = {
  fileUrl?: string;
  filename?: string;
  mimeType?: string | null;
  uri?: string | null;
};

/** A file larger than this, by its Content-Length, asks before it is downloaded. */
const ASK_ABOVE_BYTES = 25_000_000;

/** Below this width (the Artifacts panel) the Parts panel starts closed. */
const PARTS_OPEN_MIN_WIDTH = 600;

/** The card's height in chat; the Artifacts panel lifts it to fill (ArtifactViewerBody.tsx). */
const VIEWER_HEIGHT = "560px";

// The WebGL canvas does not follow DaisyUI, so it gets the app theme's colour
// itself: the same pair the IFC and mesh viewers use.
const CANVAS_BACKGROUND: Record<Theme, [number, number, number]> = {
  dark: [0.08, 0.08, 0.12],
  light: [0.91, 0.91, 0.94],
};

/** Why the viewer shows no model: the file is unreadable, its read timed out, its
 * download failed, or the browser has no 3D. */
type Failure = "read" | "timeout" | "download" | "no-3d";

const FAILURE_MESSAGE: Record<Failure, string> = {
  read: "Couldn't read this CAD file.",
  timeout: "This model took too long to open. Download it to view it in a CAD tool.",
  download: "Couldn't download this CAD file.",
  "no-3d": "This browser can't show 3D models.",
};

type Status =
  | { kind: "downloading" }
  | { kind: "ask"; bytes: number }
  | { kind: "reading" }
  | { kind: "loaded"; model: CadModel; triangles: number }
  | { kind: "empty" }
  | { kind: "error"; failure: Failure };

export function CadViewerElement({ element }: ViewerProps) {
  const props = (element as { props?: CadProps }).props ?? {};
  const fileUrl = props.fileUrl ?? element.url ?? null;
  const filename = props.filename ?? "model.step";

  if (!fileUrl) {
    return (
      <div className="text-sm text-error-ink bg-tint-error rounded px-3 py-2 my-2">
        No CAD file URL was provided to the viewer.
      </div>
    );
  }

  // Keyed by the file, so a new file starts from a new scene and state.
  return (
    <CadViewer
      key={fileUrl}
      fileUrl={fileUrl}
      filename={filename}
      format={cadFormatOf(props.mimeType ?? null, props.uri, props.filename)}
    />
  );
}

/** A response's Content-Length; null when it gives none. */
function sizeOf(response: Response): number | null {
  const length = Number(response.headers.get("Content-Length"));
  return length > 0 ? length : null;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function CadViewer({
  fileUrl,
  filename,
  format,
}: {
  fileUrl: string;
  filename: string;
  format: CadFormat | null;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<CadScene | null>(null);
  const [theme] = useTheme();
  const partsId = useId();

  const [status, setStatus] = useState<Status>(
    format ? { kind: "downloading" } : { kind: "error", failure: "read" },
  );
  // Set by "Load model": the size was asked about and the user said yes.
  const [confirmed, setConfirmed] = useState(false);
  const [shown, setShown] = useState<boolean[]>([]);
  const [partsOpen, setPartsOpen] = useState(false);
  const [perspective, setPerspective] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  // A reply far up the conversation downloads, parses and opens a WebGL context
  // only once it nears the viewport, as the mesh viewer does.
  const near = useNearViewport(rootRef);

  useEffect(() => {
    const container = canvasRef.current;
    if (!near || !container) return;
    let scene: CadScene;
    try {
      scene = new CadScene(container);
    } catch (err) {
      // No WebGL, for one: the load below finds no scene and shows the error state.
      console.error("CAD viewer scene failed:", err);
      return;
    }
    sceneRef.current = scene;
    return () => {
      scene.dispose();
      sceneRef.current = null;
    };
  }, [near]);

  // Theme → canvas background. Also applied once the viewer nears the viewport:
  // the scene is made then, after the effect above.
  useEffect(() => {
    sceneRef.current?.setBackground(CANVAS_BACKGROUND[theme]);
  }, [theme, near]);

  useEffect(() => {
    if (!format || !near) return;
    const controller = new AbortController();
    const { signal } = controller;
    // What a failure means: the step the load had reached when it failed.
    let failure: Failure = "no-3d";
    const load = async () => {
      // The scene effect above runs first; no scene means it could not be made.
      if (!sceneRef.current) throw new Error("The CAD viewer has no scene");
      failure = "download";
      const response = await fetch(fileUrl, { signal });
      if (!response.ok) throw new Error(`The CAD file answered ${response.status}`);
      // A large file stops at its headers: its body is never read.
      const bytes = confirmed ? null : sizeOf(response);
      if (bytes !== null && bytes > ASK_ABOVE_BYTES) {
        controller.abort();
        setStatus({ kind: "ask", bytes });
        return;
      }
      const content = await response.arrayBuffer();
      failure = "read";
      setStatus({ kind: "reading" });
      const model = await occtLoader.load(content, format, signal, filename);
      if (model.meshes.length === 0) {
        setStatus({ kind: "empty" });
        return;
      }
      sceneRef.current?.setModel(model);
      setShown(model.meshes.map(() => true));
      // Still mounted: an unmount aborts `signal`, so the load has rejected before here.
      setPartsOpen(rootRef.current!.clientWidth >= PARTS_OPEN_MIN_WIDTH);
      const triangles = model.meshes.reduce((sum, mesh) => sum + mesh.indices.length / 3, 0);
      setStatus({ kind: "loaded", model, triangles });
    };
    // A fetch failure, a parse failure, a worker error and a scene that could not be
    // made or fill all end here; an abort (unmount, or a large GET) is not a failure.
    load().catch((error: unknown) => {
      if (signal.aborted) return;
      setStatus({ kind: "error", failure: error instanceof CadParseTimeoutError ? "timeout" : failure });
    });
    return () => controller.abort();
  }, [fileUrl, filename, format, confirmed, near]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const formatLabel = format ? format.toUpperCase() : "file";
  const download = (
    <Button label={`Download ${formatLabel}`} size="sm" download={{ href: fileUrl, filename }} />
  );

  const handleToggleParts = (meshIndices: number[], visible: boolean) => {
    setShown((prev) => {
      const next = [...prev];
      for (const index of meshIndices) next[index] = visible;
      return next;
    });
    sceneRef.current?.setVisible(meshIndices, visible);
  };

  const handleToggleProjection = () => {
    const next = !perspective;
    setPerspective(next);
    sceneRef.current?.setProjection(next ? "perspective" : "orthographic");
  };

  const handleToggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else rootRef.current?.requestFullscreen().catch((err) => console.error("Fullscreen failed:", err));
  };

  return (
    <div
      ref={rootRef}
      className="relative my-2 w-full max-w-full overflow-hidden rounded-lg border border-line bg-base-200"
      style={{ height: VIEWER_HEIGHT }}
    >
      {status.kind === "loaded" && (
        <>
          {/* The Parts column spans the card's height, so a long tree scrolls
              inside it; it is bounded by insets, not a max height, which the
              Artifacts panel lifts (ArtifactViewerBody.tsx). Open or closed, the
              toggle is the same element, so it keeps the focus. */}
          <div
            className={`pointer-events-none absolute top-2 bottom-2 left-2 z-10 flex flex-col items-start ${
              partsOpen ? "w-60 max-w-[calc(100%-1rem)]" : ""
            }`}
          >
            <div
              className={`pointer-events-auto flex min-h-0 max-w-full flex-col ${
                partsOpen
                  ? "w-full overflow-hidden rounded-md border border-line bg-overlay shadow-overlay backdrop-blur"
                  : ""
              }`}
            >
              <div className={partsOpen ? "border-b border-line p-1" : ""}>
                <Button
                  label="Parts"
                  variant={partsOpen ? "ghost" : undefined}
                  size="xs"
                  ariaExpanded={partsOpen}
                  ariaControls={partsOpen ? partsId : undefined}
                  onClick={() => setPartsOpen(!partsOpen)}
                />
              </div>
              {partsOpen && (
                <div id={partsId} className="min-h-0 flex-1 overflow-y-auto">
                  <PartTree
                    root={status.model.root}
                    meshes={status.model.meshes}
                    visible={shown}
                    fileName={filename}
                    onToggle={handleToggleParts}
                  />
                </div>
              )}
            </div>
          </div>

          <div
            className={`absolute top-2 right-2 z-10 ${
              partsOpen ? "max-w-[calc(100%-17rem)]" : "max-w-[calc(100%-6rem)]"
            }`}
          >
            <CadToolbar
              onReset={() => sceneRef.current?.fit("iso")}
              onTop={() => sceneRef.current?.fit("top")}
              onFront={() => sceneRef.current?.fit("front")}
              onSide={() => sceneRef.current?.fit("side")}
              perspective={perspective}
              onToggleProjection={handleToggleProjection}
              fullscreen={fullscreen}
              onToggleFullscreen={handleToggleFullscreen}
              formatLabel={formatLabel}
              fileUrl={fileUrl}
              filename={filename}
            />
          </div>

          <p className="absolute right-2 bottom-2 z-10 max-w-[calc(100%-1rem)] truncate rounded-md border border-line bg-overlay px-3 py-1 text-xs text-content-subtle backdrop-blur">
            {filename} · {status.model.format} · {plural(status.model.meshes.length, "solid")} ·{" "}
            {plural(status.triangles, "triangle")}
          </p>
        </>
      )}

      {status.kind !== "loaded" && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-base-100 p-4 text-center">
          {(status.kind === "downloading" || status.kind === "reading") && (
            <>
              <span className="loading loading-spinner size-12 text-primary-ink" aria-hidden />
              <p role="status" className="text-content-muted">
                {status.kind === "downloading" ? "Downloading model…" : "Reading geometry…"}
              </p>
            </>
          )}
          {status.kind === "ask" && (
            <>
              <p className="text-content-muted">
                {filename} is {(status.bytes / 1_000_000).toFixed(1)} MB.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button
                  label="Load model"
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setStatus({ kind: "downloading" });
                    setConfirmed(true);
                  }}
                />
                {download}
              </div>
            </>
          )}
          {status.kind === "empty" && (
            <>
              <p className="text-content-muted">This file has no solids to show.</p>
              {download}
            </>
          )}
          {status.kind === "error" && (
            <>
              <Alert tone="error" title={FAILURE_MESSAGE[status.failure]} />
              {download}
            </>
          )}
        </div>
      )}

      {/* The canvas: absolutely positioned, so it never gives the chat's
          (min-width:auto) flex message body an intrinsic width to grow on. */}
      <div ref={canvasRef} role="img" aria-label={`${filename} 3D view`} className="absolute inset-0" />
    </div>
  );
}

export default CadViewerElement;
