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

/* Pure helpers for the Artifacts library: the card, header and status strip
 * text, the list order, and the search, type filter and status tabs.
 * JSX-free, so they're tested in Node. */
import type { DetailsPopoverContent } from "@/components/ui/DetailsPopover";
import type { SelectOption } from "@/components/ui/Select";
import type { StatusPillTone } from "@/components/ui/StatusPill";
import { artifactContentUrl } from "@/lib/api/client";
import { formatBytes } from "@/lib/bytes";
import { meshManifestProps } from "@/features/artifacts/meshManifest";
import { filterList, type ListFilterConfig } from "@/lib/listFilter";
import type { ArtifactReview, LibraryArtifact } from "./types";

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
const MODEL_HINTS = new Set(["ifc", "cad", "mesh"]);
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
  cad: "CAD viewer",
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
 * Where the artifact's bytes are, for the viewer and Download. Undefined when
 * there is nothing to fetch: an artifact with no content route here (a
 * placeholder with no sample file behind it).
 */
export function artifactFile(artifact: LibraryArtifact): { href: string } | undefined {
  if (artifact.no_file) return undefined;
  return { href: artifactContentUrl(artifact) };
}

/** The review status as the card and header pill show it (Figma K.1, K.3). */
const REVIEW_PILLS: Record<ArtifactReview["status"], { label: string; tone: StatusPillTone }> = {
  pending: { label: "Pending review", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  uploaded: { label: "Uploaded", tone: "neutral" },
};

export const reviewPill = (review: ArtifactReview) => REVIEW_PILLS[review.status];

/** How long a review has waited, as the strip and popover show it: "40m", "3h", "2d". Never under a minute. */
export function waitText(since: string, now: number): string {
  const wait = Math.max(0, now - Date.parse(since));
  if (wait < HOUR) return `${Math.max(1, Math.floor(wait / MINUTE))}m`;
  if (wait < DAY) return `${Math.floor(wait / HOUR)}h`;
  return `${Math.floor(wait / DAY)}d`;
}

/** The status strip's one line for each review status (Figma K.1, K.3). */
export function reviewStripText(artifact: LibraryArtifact, now: number): string {
  const { review } = artifact;
  switch (review.status) {
    case "pending":
      return `Waiting on a review · not yet approved for use · ${waitText(review.raised_at, now)}`;
    case "approved":
      return `Approved by ${review.by} · ${createdText(review.at)} · ${review.checkpoint}`;
    case "uploaded":
      return `Uploaded by ${artifact.started_by} · ${createdText(artifact.created_at)} · no review needed`;
  }
}

/** The pending strip's Details popover (Figma K.7): why it waits, and on whom. */
export function pendingDetails(
  review: Extract<ArtifactReview, { status: "pending" }>,
  now: number,
): DetailsPopoverContent {
  return {
    kind: "info",
    title: "Waiting on a review · not yet approved for use",
    body: `Checkpoint ${review.checkpoint} was raised when this artifact was produced. Until someone approves it, it can be viewed and traced, but later jobs can't use it as an input.`,
    rows: [
      { label: "Checkpoint", value: review.checkpoint },
      { label: "Assigned to", value: review.assigned_to },
      { label: "Waiting", value: waitText(review.raised_at, now) },
    ],
  };
}

/** The status tabs over the list (Figma K.1): every artifact, or one review status. */
export type ArtifactStatusTab = "all" | ArtifactReview["status"];

export const ARTIFACT_STATUS_TABS: readonly { id: ArtifactStatusTab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "pending", label: "Pending" },
  { id: "approved", label: "Approved" },
  { id: "uploaded", label: "Uploaded" },
];

/** The type filter's "everything" value. */
export const ALL_TYPES = "all";

/** What search reads (Figma K.5): the file name, description, job ID and agent name. */
export const ARTIFACT_SEARCH: ListFilterConfig<LibraryArtifact> = {
  searchFields: [
    (artifact) => artifact.name,
    (artifact) => artifact.description,
    (artifact) => (artifact.origin.kind === "job" ? artifact.origin.jobId : ""),
    (artifact) => (artifact.origin.kind === "job" ? artifact.origin.agent : ""),
  ],
};

/** "All types", then each kind the artifacts have (as their tags show it), A to Z. */
export function typeOptions(artifacts: readonly LibraryArtifact[]): SelectOption[] {
  const kinds = [...new Set(artifacts.map(kindLabel))].sort();
  return [{ value: ALL_TYPES, label: "All types" }, ...kinds.map((kind) => ({ value: kind, label: kind }))];
}

/** The search, type and status tab over the list. */
export interface ArtifactFilters {
  query: string;
  type: string;
  status: ArtifactStatusTab;
}

export const NO_FILTERS: ArtifactFilters = { query: "", type: ALL_TYPES, status: "all" };

const STATUS_IDS = new Set<string>(ARTIFACT_STATUS_TABS.map((t) => t.id));

/** The filters a URL query holds (`?q=…&type=IFC&status=pending`); anything missing or unknown is "all". */
export function filtersFromQuery(params: URLSearchParams): ArtifactFilters {
  const status = params.get("status") ?? "";
  return {
    query: params.get("q") ?? "",
    type: params.get("type") || ALL_TYPES,
    status: STATUS_IDS.has(status) ? (status as ArtifactStatusTab) : "all",
  };
}

/** The URL query for these filters, leaving out each one that's "all" or empty. */
export function queryFromFilters(filters: ArtifactFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.query) params.set("q", filters.query);
  if (filters.type !== ALL_TYPES) params.set("type", filters.type);
  if (filters.status !== "all") params.set("status", filters.status);
  return params;
}

/** The artifacts the search and type filter let through, before the status tab. */
export function searchArtifacts(
  artifacts: readonly LibraryArtifact[],
  { query, type }: Pick<ArtifactFilters, "query" | "type">,
): readonly LibraryArtifact[] {
  const ofType =
    type === ALL_TYPES ? artifacts : artifacts.filter((artifact) => kindLabel(artifact) === type);
  return filterList(ofType, ARTIFACT_SEARCH, { query, facet: "all" });
}

/** How many artifacts each status tab holds, of those the search and type filter let through. */
export function statusCounts(artifacts: readonly LibraryArtifact[]): Record<ArtifactStatusTab, number> {
  const counts = { all: artifacts.length, pending: 0, approved: 0, uploaded: 0 };
  for (const artifact of artifacts) counts[artifact.review.status] += 1;
  return counts;
}

/** The artifacts every filter lets through, in list order. */
export function filterArtifacts(
  artifacts: readonly LibraryArtifact[],
  filters: ArtifactFilters,
): readonly LibraryArtifact[] {
  const searched = searchArtifacts(artifacts, filters);
  return filters.status === "all" ? searched : searched.filter((a) => a.review.status === filters.status);
}
