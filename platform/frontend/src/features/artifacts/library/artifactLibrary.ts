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

/* Pure helpers for the Artifacts library: the card and header text and the
 * list order. JSX-free, so they're tested in Node. */
import { artifactContentUrl } from "@/lib/api/client";
import { formatBytes } from "@/lib/bytes";
import { meshManifestProps } from "@/features/artifacts/meshManifest";
import type { LibraryArtifact } from "./types";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Newest first (Figma K.1, "Sort: newest first"). */
export function sortNewestFirst(artifacts: readonly LibraryArtifact[]): LibraryArtifact[] {
  return [...artifacts].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/**
 * The file kind, as the card's tag and the header show it: the extension in
 * capitals ("plant_rc7.ifc" is "IFC"), else the render hint.
 */
export function kindLabel(artifact: Pick<LibraryArtifact, "name" | "render_hint">): string {
  const dot = artifact.name.lastIndexOf(".");
  const ext = dot > 0 ? artifact.name.slice(dot + 1) : "";
  return (ext || artifact.render_hint).toUpperCase();
}

/** 3D models and meshes, by render hint or, for a mesh file with no viewer, by extension. */
const MODEL_HINTS = new Set(["ifc", "mesh"]);
const MODEL_KINDS = new Set(["VTK", "VTU", "EXO"]);

/** True for a 3D model or mesh, which gets the box icon (Figma K.1). */
export function isModel(artifact: Pick<LibraryArtifact, "name" | "render_hint">): boolean {
  return MODEL_HINTS.has(artifact.render_hint) || MODEL_KINDS.has(kindLabel(artifact));
}

/** The card's meta line: what it is, then who made it ("· uploaded by …" for an upload). */
export function metaLine(artifact: LibraryArtifact): string {
  const by = artifact.origin.kind === "job" ? artifact.origin.agent : `uploaded by ${artifact.origin.by}`;
  return `${artifact.description} · ${by}`;
}

/** The card's source and size: "JOB-4033 · 24.8 MB", or "Upload · 14 KB". */
export function sourceLine(artifact: LibraryArtifact): string {
  const source = artifact.origin.kind === "job" ? artifact.origin.jobId : "Upload";
  return `${source} · ${formatBytes(artifact.size_bytes)}`;
}

/**
 * How old it is on the card: "40m ago" and "2h ago" within a day, then the
 * date ("Nov 17"). Never under a minute, so a new one reads "1m ago".
 */
export function ageText(createdAt: string, now: number): string {
  const age = Math.max(0, now - Date.parse(createdAt));
  if (age < HOUR) return `${Math.max(1, Math.floor(age / MINUTE))}m ago`;
  if (age < DAY) return `${Math.floor(age / HOUR)}h ago`;
  return new Date(createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** The header's Created value: "Nov 30, 08:52". */
export function createdText(createdAt: string): string {
  const d = new Date(createdAt);
  const date = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `${date}, ${time}`;
}

/**
 * The platform viewer for each render hint, as the viewer bar names it (Figma
 * K.1 "IFC viewer"). Every hint is listed, so a new one fails to compile until
 * it gets a name or undefined (no viewer: the frame's fallback).
 */
const VIEWER_NAMES: Record<LibraryArtifact["render_hint"], string | undefined> = {
  ifc: "IFC viewer",
  mesh: "Mesh viewer",
  json: "JSON viewer",
  pdf: "PDF viewer",
  image: "Image viewer",
  code: "Code viewer",
  report: "Report viewer",
  table: "Table viewer",
  mermaid: "Diagram viewer",
  thermal: "Thermal viewer",
  reference: "Reference viewer",
  html: "HTML viewer",
  file: undefined,
  unknown: undefined,
};

/**
 * The viewer that shows this artifact, or undefined when none can: its render
 * hint has no viewer, or it is a mesh with no manifest to load.
 */
export function viewerName(artifact: LibraryArtifact): string | undefined {
  // The same test artifactToElement uses, so the bar never names the mesh viewer over a plain file card.
  if (artifact.render_hint === "mesh" && !meshManifestProps(artifact.json_body) && !artifact.mesh_url)
    return undefined;
  return VIEWER_NAMES[artifact.render_hint];
}

/**
 * Where the artifact's bytes are, for the viewer and Download, and what kind
 * of file it is. Undefined when there is nothing to fetch: an artifact with no
 * content route here (a placeholder with no sample file behind it).
 */
export function artifactFile(artifact: LibraryArtifact): { href: string; kind: string } | undefined {
  if (artifact.no_file) return undefined;
  return { href: artifactContentUrl(artifact), kind: kindLabel(artifact) };
}
