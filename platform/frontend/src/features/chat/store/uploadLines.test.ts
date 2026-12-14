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

import type { ArtifactMeta, UploadDescriptor, UploadStatus } from "@/lib/api/types";
import type { ChatItem } from "./chat";
import {
  conversationUploads,
  formatBytes,
  pendingUploadLines,
  restoredUploadLines,
  settleUploadLines,
  type UploadLine,
} from "./uploadLines.ts";

const descriptors: UploadDescriptor[] = [
  { upload_id: "u-1", name: "status.png", mime_type: "image/png", size_bytes: 147456 },
  { upload_id: "u-2", name: "notes.pdf", mime_type: "application/pdf", size_bytes: 2048 },
];

const artifact = (artifact_id: string): ArtifactMeta => ({
  artifact_id,
  name: `${artifact_id}.png`,
  mime_type: "image/png",
  description: "",
  tags: [],
  render_hint: "image",
});

const savedLine = (key: string, a: ArtifactMeta | null, sizeBytes: number | null = 1): UploadLine => ({
  key,
  name: `${key}.png`,
  mimeType: "image/png",
  sizeBytes,
  status: "saved",
  artifact: a,
});

const user = (id: string, uploads: UploadLine[]): ChatItem => ({ kind: "user", id, text: "", uploads });

const statuses = (lines: UploadLine[]) => lines.map((l) => [l.name, l.status]);

test("pending lines from two descriptors are both saving", () => {
  const lines = pendingUploadLines(descriptors);

  assert.deepEqual(statuses(lines), [
    ["status.png", "saving"],
    ["notes.pdf", "saving"],
  ]);
  assert.deepEqual(
    lines.map((l) => [l.key, l.mimeType, l.sizeBytes, l.artifact]),
    [
      ["u-1", "image/png", 147456, null],
      ["u-2", "application/pdf", 2048, null],
    ],
  );
});

test("one saved and one failed record settle to one saved and one not_saved line, each keeping its key", () => {
  const png = artifact("a-png");
  const records: UploadStatus[] = [
    {
      name: "status.png",
      mime_type: "image/png",
      size_bytes: 147456,
      saved: true,
      artifact_id: "a-png",
      artifact: png,
    },
    { name: "notes.pdf", mime_type: "application/pdf", size_bytes: 2048, saved: false },
  ];

  const lines = settleUploadLines(pendingUploadLines(descriptors), records);

  assert.deepEqual(statuses(lines), [
    ["status.png", "saved"],
    ["notes.pdf", "not_saved"],
  ]);
  assert.equal(lines[0].artifact, png);
  assert.equal(lines[1].artifact, null);
  // The records keep attach order, so each settled line keeps its pending line's key and
  // React updates the row in place instead of remounting it.
  assert.deepEqual(
    lines.map((l) => l.key),
    ["u-1", "u-2"],
  );
});

test("a failed request or a response with no records settles every pending line to unknown", () => {
  // A line left `saving` here would spin forever: the turn has ended. A line set to
  // `not_saved` would claim a failure that no record reports.
  const cases: [string, UploadStatus[] | null | undefined][] = [
    ["a failed request (null)", null],
    ["a response without the field (undefined)", undefined],
    ["a response with no records ([])", []],
  ];

  for (const [label, uploads] of cases) {
    const lines = settleUploadLines(pendingUploadLines(descriptors), uploads);

    assert.deepEqual(
      statuses(lines),
      [
        ["status.png", "unknown"],
        ["notes.pdf", "unknown"],
      ],
      label,
    );
  }
});

test("conversationUploads lists each saved upload once, in turn order, and skips not_saved and unknown lines", () => {
  const first = artifact("a-1");
  const second = artifact("a-2");
  const items: ChatItem[] = [
    user("t1", [
      savedLine("one", first, 147456),
      { ...savedLine("gone", artifact("a-x")), status: "not_saved" },
      { ...savedLine("unsure", artifact("a-y")), status: "unknown" },
    ]),
    {
      kind: "assistant",
      id: "r1",
      text: "",
      artifacts: [],
      recommendedMaterials: [],
      followUpSuggestions: [],
    },
    user("t2", [
      savedLine("again", first, 9),
      savedLine("two", second, null),
      savedLine("uncatalogued", null),
    ]),
  ];

  assert.deepEqual(
    conversationUploads(items).map((u) => [u.artifact.artifact_id, u.sizeBytes]),
    [
      ["a-1", 147456],
      ["a-2", null],
    ],
  );
  assert.equal(conversationUploads(items)[0].artifact, first);
});

test("a saved record the catalog lacks gives a saved line with no artifact, which conversationUploads skips", () => {
  const png = artifact("a-png");
  const records: UploadStatus[] = [
    {
      name: "status.png",
      mime_type: "image/png",
      size_bytes: 147456,
      saved: true,
      artifact_id: "a-png",
      artifact: png,
    },
    {
      name: "notes.pdf",
      mime_type: "application/pdf",
      size_bytes: 2048,
      saved: true,
      artifact_id: "a-pdf",
      artifact: null,
    },
  ];

  const restored = restoredUploadLines(records);
  const settled = settleUploadLines(pendingUploadLines(descriptors), records);

  for (const lines of [restored, settled]) {
    assert.deepEqual(
      lines.map((l) => [l.name, l.status, l.artifact]),
      [
        ["status.png", "saved", png],
        ["notes.pdf", "saved", null],
      ],
    );
  }
  assert.deepEqual(
    conversationUploads([user("t1", settled)]).map((u) => [u.artifact.artifact_id, u.sizeBytes]),
    [["a-png", 147456]],
  );
});

test("formatBytes shows binary units", () => {
  assert.equal(formatBytes(147456), "144 KB");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(3 * 1024 * 1024), "3.0 MB");
});
