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

import assert from "node:assert/strict";
import { test } from "vitest";
import {
  ALL_TYPES,
  ageText,
  filterArtifacts,
  filtersFromQuery,
  NO_FILTERS,
  queryFromFilters,
  searchArtifacts,
  statusCounts,
  typeOptions,
  createdText,
  isModel,
  kindLabel,
  metaLine,
  pendingDetails,
  reviewPill,
  reviewStripText,
  sortNewestFirst,
  sourceLine,
  viewerName,
  waitText,
} from "./artifactLibrary";
import type { LibraryArtifact } from "./types";

const NOW = Date.UTC(2026, 11, 4, 12);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const artifact = (over: Partial<LibraryArtifact> = {}): LibraryArtifact => ({
  artifact_id: "ART-1",
  name: "plant_rc7.ifc",
  description: "3D facility model",
  tags: [],
  render_hint: "ifc",
  size_bytes: 24.8 * 1024 * 1024,
  origin: { kind: "job", jobId: "JOB-4033", agent: "BIM & Layout Agent v1.2" },
  started_by: "Dr. A. Vance",
  created_at: new Date(NOW - 2 * HOUR).toISOString(),
  details: { format: "IFC 4", checksum: "sha256 7c1e…a04f", scope: "Project", stored_in: "DeepLynx" },
  lineage: { made_from: [], used_by: [], produced: [] },
  review: { status: "uploaded" },
  ...over,
});

test("sortNewestFirst puts the newest first and leaves the input alone", () => {
  const old = artifact({ artifact_id: "old", created_at: new Date(NOW - DAY).toISOString() });
  const recent = artifact({ artifact_id: "new", created_at: new Date(NOW - MINUTE).toISOString() });
  const input = [old, recent];

  assert.deepEqual(
    sortNewestFirst(input).map((a) => a.artifact_id),
    ["new", "old"],
  );
  assert.deepEqual(
    input.map((a) => a.artifact_id),
    ["old", "new"],
  );
});

test("kindLabel is the extension in capitals, else the render hint", () => {
  assert.equal(kindLabel(artifact()), "IFC");
  assert.equal(kindLabel(artifact({ name: "report", render_hint: "pdf" })), "PDF");
  assert.equal(kindLabel(artifact({ name: ".env", render_hint: "file" })), "FILE");
});

test("a cad artifact is a 3D model, though its extension is not a mesh kind", () => {
  assert.equal(isModel(artifact({ name: "bracket_assembly.step", render_hint: "cad" })), true);
});

test("a cad artifact is shown in the CAD viewer", () => {
  assert.equal(viewerName(artifact({ name: "bracket_assembly.step", render_hint: "cad" })), "CAD viewer");
});

test("metaLine names the agent for a job and the person for an upload", () => {
  assert.equal(metaLine(artifact()), "3D facility model · BIM & Layout Agent v1.2");
  assert.equal(
    metaLine(artifact({ description: "System sizing", origin: { kind: "upload", by: "Dr. A. Vance" } })),
    "System sizing · uploaded by Dr. A. Vance",
  );
});

test("sourceLine shows the job or Upload, then the size", () => {
  assert.equal(sourceLine(artifact()), "JOB-4033 · 24.8 MB");
  assert.equal(
    sourceLine(artifact({ size_bytes: 14 * 1024, origin: { kind: "upload", by: "M. Ortiz" } })),
    "Upload · 14 KB",
  );
});

test("ageText reads minutes, then hours, then the date", () => {
  const ago = (ms: number) => ageText(new Date(NOW - ms).toISOString(), NOW);
  assert.equal(ago(0), "1m ago");
  assert.equal(ago(40 * MINUTE), "40m ago");
  assert.equal(ago(2 * HOUR), "2h ago");
  assert.equal(ago(23 * HOUR), "23h ago");
  // Local noon, so the day is the same in every time zone
  assert.equal(ageText(new Date(2026, 10, 17, 12).toISOString(), NOW), "Nov 17");
  // A clock a little behind the server's never shows a negative age
  assert.equal(ago(-5 * MINUTE), "1m ago");
});

test("createdText is the date and the 24-hour time", () => {
  const created = new Date(2026, 10, 30, 8, 52).toISOString();
  assert.equal(createdText(created), "Nov 30, 08:52");
});

const PENDING = {
  status: "pending" as const,
  checkpoint: "CKP-8852",
  assigned_to: "Reviewers · MARVEL",
  raised_at: new Date(NOW - 40 * MINUTE).toISOString(),
};

test("reviewPill is warning for pending, success for approved, neutral for an upload", () => {
  assert.deepEqual(reviewPill(PENDING), { label: "Pending review", tone: "warning" });
  assert.deepEqual(reviewPill({ status: "approved", checkpoint: "C", by: "M", at: "" }), {
    label: "Approved",
    tone: "success",
  });
  assert.deepEqual(reviewPill({ status: "uploaded" }), { label: "Uploaded", tone: "neutral" });
});

test("waitText reads minutes, then hours, then days", () => {
  const since = (ms: number) => waitText(new Date(NOW - ms).toISOString(), NOW);
  assert.equal(since(0), "1m");
  assert.equal(since(40 * MINUTE), "40m");
  assert.equal(since(3 * HOUR), "3h");
  assert.equal(since(2 * DAY + HOUR), "2d");
  assert.equal(since(-MINUTE), "1m");
});

test("reviewStripText says what the review is waiting on, who approved it, or who uploaded it", () => {
  assert.equal(
    reviewStripText(artifact({ review: PENDING }), NOW),
    "Waiting on a review · not yet approved for use · 40m",
  );
  const at = new Date(2026, 10, 30, 9, 14).toISOString();
  assert.equal(
    reviewStripText(
      artifact({ review: { status: "approved", checkpoint: "CKP-8850", by: "M. Ortiz", at } }),
      NOW,
    ),
    "Approved by M. Ortiz · Nov 30, 09:14 · CKP-8850",
  );
  const created = new Date(2026, 10, 29, 15, 2).toISOString();
  assert.equal(
    reviewStripText(
      artifact({ started_by: "M. Ortiz", created_at: created, review: { status: "uploaded" } }),
      NOW,
    ),
    "Uploaded by M. Ortiz · Nov 29, 15:02 · no review needed",
  );
});

test("pendingDetails names the checkpoint, who it's assigned to and the wait", () => {
  const content = pendingDetails(PENDING, NOW);
  assert.equal(content.kind, "info");
  assert.ok(content.kind === "info" && content.body.includes("CKP-8852"));
  assert.deepEqual(content.kind === "info" && content.rows, [
    { label: "Checkpoint", value: "CKP-8852" },
    { label: "Assigned to", value: "Reviewers · MARVEL" },
    { label: "Waiting", value: "40m" },
  ]);
});

const library = () => [
  artifact({
    artifact_id: "A",
    review: { status: "approved", checkpoint: "C", by: "Ortiz", at: "2026-12-01T00:00:00Z" },
  }),
  artifact({
    artifact_id: "B",
    name: "modal_results.json",
    description: "Modal analysis results",
    render_hint: "json",
    origin: { kind: "job", jobId: "JOB-4034", agent: "Structural Analysis Agent" },
    review: {
      status: "pending",
      checkpoint: "C",
      assigned_to: "Reviewers",
      raised_at: "2026-12-01T00:00:00Z",
    },
  }),
  artifact({
    artifact_id: "C",
    name: "sizing.json",
    description: "System sizing",
    render_hint: "json",
    origin: { kind: "upload", by: "Vance" },
    review: { status: "uploaded" },
  }),
];
const ids = (list: readonly LibraryArtifact[]) => list.map((a) => a.artifact_id);

test("search reads the name, description, job ID and agent, ignoring case and spaces around it", () => {
  const all = library();
  assert.deepEqual(ids(searchArtifacts(all, { query: "MODAL_", type: ALL_TYPES })), ["B"]);
  assert.deepEqual(ids(searchArtifacts(all, { query: "system sizing", type: ALL_TYPES })), ["C"]);
  assert.deepEqual(ids(searchArtifacts(all, { query: " job-4034 ", type: ALL_TYPES })), ["B"]);
  assert.deepEqual(ids(searchArtifacts(all, { query: "structural", type: ALL_TYPES })), ["B"]);
  // An upload has no job or agent to match
  assert.deepEqual(ids(searchArtifacts(all, { query: "Vance", type: ALL_TYPES })), []);
  assert.deepEqual(ids(searchArtifacts(all, { query: "", type: ALL_TYPES })), ["A", "B", "C"]);
});

test("the type filter keeps one kind, by the tag the card shows", () => {
  assert.deepEqual(ids(searchArtifacts(library(), { query: "", type: "JSON" })), ["B", "C"]);
  assert.deepEqual(ids(searchArtifacts(library(), { query: "", type: "PDF" })), []);
});

test("type options are All types, then each kind there is, A to Z", () => {
  assert.deepEqual(typeOptions(library()), [
    { value: "all", label: "All types" },
    { value: "IFC", label: "IFC" },
    { value: "JSON", label: "JSON" },
  ]);
  assert.deepEqual(typeOptions([]), [{ value: "all", label: "All types" }]);
});

test("counts are per review status, and the status tab narrows after search and type", () => {
  assert.deepEqual(statusCounts(library()), { all: 3, pending: 1, approved: 1, uploaded: 1 });
  assert.deepEqual(ids(filterArtifacts(library(), { ...NO_FILTERS, status: "pending" })), ["B"]);
  assert.deepEqual(ids(filterArtifacts(library(), { query: "", type: "JSON", status: "approved" })), []);
  assert.deepEqual(ids(filterArtifacts(library(), NO_FILTERS)), ["A", "B", "C"]);
});

test("filters go to and from the URL query, leaving out the defaults and ignoring an unknown status", () => {
  const filters = { query: "plant rc7", type: "IFC", status: "approved" as const };
  assert.equal(queryFromFilters(filters).toString(), "q=plant+rc7&type=IFC&status=approved");
  assert.deepEqual(filtersFromQuery(queryFromFilters(filters)), filters);
  assert.equal(queryFromFilters(NO_FILTERS).toString(), "");
  assert.deepEqual(filtersFromQuery(new URLSearchParams("")), NO_FILTERS);
  assert.deepEqual(filtersFromQuery(new URLSearchParams("status=lost&type=")), NO_FILTERS);
});
