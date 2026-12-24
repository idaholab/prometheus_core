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

import { expect, test } from "vitest";
import { createdText } from "@/features/artifacts/library/artifactLibrary";
import type { LibraryArtifact } from "@/features/artifacts/library/types";
import type { TreeNode } from "./familyTree";
import { nodeRecord, nodeText } from "./treeText";

const NOW = Date.parse("2026-11-30T10:40:00Z");
const MADE = "2026-11-30T08:40:00Z";

const ARTIFACT: LibraryArtifact = {
  artifact_id: "ART-1",
  name: "plant_rc7.ifc",
  mime_type: null,
  description: "3D facility model",
  tags: [],
  render_hint: "ifc",
  content_url: "/files/ART-1",
  size_bytes: 24.8 * 1024 * 1024,
  origin: {
    kind: "job",
    jobId: "JOB-4033",
    agent: "BIM & Layout Agent v1.2",
    step: 2,
    parameters: "grid 0.5 m",
    image: "img 4f2a…9c1e",
    duration: "11m 42s",
  },
  started_by: "Dr. A. Vance",
  created_at: MADE,
  details: {
    format: "IFC 4 · building model",
    checksum: "sha256 0",
    scope: "Project",
    stored_in: "DeepLynx",
  },
  lineage: { made_from: [], used_by: [], produced: [] },
  review: { status: "approved", checkpoint: "CKP-8850", by: "M. Ortiz", at: MADE },
};

const UPLOAD: LibraryArtifact = {
  ...ARTIFACT,
  artifact_id: "ART-2",
  name: "sizing.json",
  description: "System sizing",
  size_bytes: 14 * 1024,
  origin: { kind: "upload", by: "M. Ortiz" },
  review: { status: "uploaded" },
};

const PENDING_REVIEW = {
  status: "pending",
  checkpoint: "CKP-8852",
  assigned_to: "Reviewers · MARVEL",
  raised_at: "2026-11-30T10:00:00Z",
} as const;

const artifactNode = (
  artifact: LibraryArtifact | undefined,
  role: "this" | "upload" | "artifact",
): TreeNode => ({
  kind: "artifact",
  id: "n",
  layer: 0,
  ref: { artifact_id: artifact?.artifact_id ?? "ART-9", name: artifact?.name ?? "gone.json" },
  artifact,
  role,
});

const RUN: TreeNode = {
  kind: "run",
  id: "r",
  layer: -1,
  jobId: "JOB-4033",
  title: "BIM & Layout Agent v1.2",
  run: ARTIFACT.origin.kind === "job" ? ARTIFACT.origin : undefined,
  started_by: "Dr. A. Vance",
  at: MADE,
};

// Behavior: an artifact node says what it is (this one, an uploaded input, a
// pending output or another artifact), and its second line says who uploaded
// it or how big it is.
test("artifact nodes name their role, and say who uploaded them or how big they are", () => {
  expect(nodeText(artifactNode(ARTIFACT, "this"), NOW)).toEqual({
    kicker: "This artifact",
    title: "plant_rc7.ifc",
    detail: "3D facility model · 24.8 MB",
    tone: "this",
  });
  expect(nodeText(artifactNode(UPLOAD, "upload"), NOW)).toEqual({
    kicker: "Input · uploaded",
    title: "sizing.json",
    detail: "System sizing · M. Ortiz",
    tone: "plain",
  });
  expect(nodeText(artifactNode({ ...ARTIFACT, review: PENDING_REVIEW }, "artifact"), NOW)).toMatchObject({
    kicker: "Artifact · pending review",
    tone: "pending",
  });
  expect(nodeText(artifactNode(ARTIFACT, "artifact"), NOW)).toMatchObject({
    kicker: "Artifact",
    tone: "plain",
  });
});

// Behavior: an artifact the library doesn't have shows its name and ID.
test("an artifact the library doesn't have shows its name and ID", () => {
  expect(nodeText(artifactNode(undefined, "artifact"), NOW)).toEqual({
    kicker: "Artifact",
    title: "gone.json",
    detail: "ART-9",
    tone: "plain",
  });
});

// Behavior: a run shows its agent, then its job, step and time; with none of
// those on record, just its job.
test("a run shows its agent, job, step and time, or just its job", () => {
  expect(nodeText(RUN, NOW)).toEqual({
    kicker: "Agent run",
    title: "BIM & Layout Agent v1.2",
    detail: `JOB-4033 · step 2 · ${createdText(MADE)}`,
    tone: "plain",
  });
  const bare: TreeNode = { kind: "run", id: "r", layer: 1, jobId: "JOB-9", title: "Structural Analysis" };
  expect(nodeText(bare, NOW).detail).toBe("JOB-9");
});

// Behavior: a decision says who approved it and when, or who it waits on and
// for how long.
test("a decision says who approved it and when, or who it waits on and how long", () => {
  const approved: TreeNode = {
    kind: "decision",
    id: "d",
    layer: 0,
    artifactId: "ART-1",
    review: { status: "approved", checkpoint: "CKP-8850", by: "M. Ortiz", at: MADE },
  };
  const pending: TreeNode = { ...approved, review: PENDING_REVIEW };

  expect(nodeText(approved, NOW)).toEqual({
    kicker: "Decision · approved",
    title: "M. Ortiz · Approver",
    detail: `CKP-8850 · ${createdText(MADE)}`,
    tone: "approved",
  });
  expect(nodeText(pending, NOW)).toEqual({
    kicker: "Decision · pending",
    title: "Reviewers · MARVEL",
    detail: "CKP-8852 · waiting 40m",
    tone: "pending",
  });
  expect(nodeRecord(approved, NOW, false)).toEqual({
    kicker: "Decision · approved",
    id: "CKP-8850",
    title: "M. Ortiz · Approver",
    rows: [
      { label: "approved by", value: "M. Ortiz" },
      { label: "approved", value: createdText(MADE) },
    ],
    action: "approvals",
  });
  expect(nodeRecord(pending, NOW, false)).toMatchObject({
    kicker: "Decision · pending",
    title: "Reviewers · MARVEL",
    rows: [
      { label: "assigned to", value: "Reviewers · MARVEL" },
      { label: "waiting", value: "40m" },
    ],
  });
});

// Behavior: an artifact's record lists its type, size, maker and time, and
// offers Open only for another artifact that's in the library.
test("an artifact's record has its details, and Open only for another artifact here", () => {
  expect(nodeRecord(artifactNode(ARTIFACT, "artifact"), NOW, true)).toEqual({
    kicker: "Artifact",
    id: "ART-1",
    title: "plant_rc7.ifc",
    rows: [
      { label: "type", value: "IFC 4 · building model" },
      { label: "size", value: "24.8 MB" },
      { label: "made by", value: "BIM & Layout Agent v1.2" },
      { label: "created", value: createdText(MADE) },
    ],
    action: "open",
  });
  expect(nodeRecord(artifactNode(UPLOAD, "upload"), NOW, true).rows[2]).toEqual({
    label: "uploaded by",
    value: "M. Ortiz",
  });
  expect(nodeRecord(artifactNode(ARTIFACT, "this"), NOW, true)).toMatchObject({
    kicker: "This artifact",
    action: undefined,
  });
  expect(nodeRecord(artifactNode(ARTIFACT, "artifact"), NOW, false).action).toBeUndefined();
  expect(nodeRecord(artifactNode(undefined, "artifact"), NOW, false).rows).toEqual([]);
});

// Behavior: a run's record lists what's on record about it, links to the Jobs
// Console, and names its step beside the job.
test("a run's record lists what's on record and links to the Jobs Console", () => {
  expect(nodeRecord(RUN, NOW, false)).toEqual({
    kicker: "Agent run",
    id: "JOB-4033 step 2",
    title: "BIM & Layout Agent v1.2",
    rows: [
      { label: "started by", value: "Dr. A. Vance" },
      { label: "parameters", value: "grid 0.5 m" },
      { label: "image", value: "img 4f2a…9c1e" },
      { label: "duration", value: "11m 42s" },
    ],
    action: "jobs",
  });
  const bare: TreeNode = { kind: "run", id: "r", layer: 1, jobId: "JOB-9", title: "Structural Analysis" };
  expect(nodeRecord(bare, NOW, false)).toMatchObject({ id: "JOB-9", rows: [] });
});
