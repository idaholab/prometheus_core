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
import { ageText, createdText, kindLabel, metaLine, sortNewestFirst, sourceLine } from "./artifactLibrary";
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
