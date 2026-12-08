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
 * The upload lines of a user turn: one line per file the user attached to it.
 *
 * The Prometheus Artifact Contract gives user uploads to "the upload-preview path": an
 * upload never renders as a response artifact (see `artifactsPerTurn`, which keeps user
 * turns empty), only here, under the user message that carried it. A line is `saving`
 * from the send until the turn ends, then `saved` or `not_saved` from the response's
 * `uploads` records, or `unknown` when the turn ends without them. A reopened
 * conversation rebuilds the lines from the user turn's `ConversationMessage.uploads`.
 *
 * Kept as a leaf module of pure functions, like `transcriptArtifacts.ts`; the only
 * import from `chat.ts` is a type, so there is no runtime cycle.
 */

import type { ArtifactMeta, UploadDescriptor, UploadStatus } from "@/lib/api/types";
import type { ChatItem } from "./chat";

export type UploadLineStatus = "saving" | "saved" | "not_saved" | "unknown";

export interface UploadLine {
  key: string;
  name: string;
  mimeType: string;
  sizeBytes: number | null;
  status: UploadLineStatus;
  /** The catalog entry of a saved upload; `null` when not saved or not in the catalog. */
  artifact: ArtifactMeta | null;
}

/** The lines of a turn that is still in flight: one `saving` line per staged file. */
export function pendingUploadLines(descriptors: UploadDescriptor[]): UploadLine[] {
  return descriptors.map((d) => ({
    key: d.upload_id,
    name: d.name,
    mimeType: d.mime_type,
    sizeBytes: d.size_bytes,
    status: "saving",
    artifact: null,
  }));
}

/**
 * The lines once the turn has ended: the response's records replace the pending lines.
 * A response without records, or a failed request (`null`), settles every pending line
 * to `unknown`, so no line keeps spinning: the client cannot tell whether DeepLynx saved
 * the file, so it makes no save claim. Only a record with `saved: false` is `not_saved`.
 */
export function settleUploadLines(
  pending: UploadLine[],
  uploads: UploadStatus[] | null | undefined,
): UploadLine[] {
  if (!uploads?.length) return pending.map((line) => ({ ...line, status: "unknown" }));
  // The records keep the order the files were attached in, so each settled line keeps
  // its pending line's key and React updates the row in place.
  return restoredUploadLines(uploads).map((line, i) => ({ ...line, key: pending[i]?.key ?? line.key }));
}

/** One line per upload record. A saved record whose artifact the catalog lacks still shows `saved`. */
export function restoredUploadLines(uploads: UploadStatus[]): UploadLine[] {
  return uploads.map((u, i) => ({
    key: `${i}-${u.name}`,
    name: u.name,
    mimeType: u.mime_type,
    sizeBytes: u.size_bytes ?? null,
    status: u.saved ? "saved" : "not_saved",
    artifact: u.saved ? (u.artifact ?? null) : null,
  }));
}

/** A saved upload of the conversation, with the size its upload line recorded. */
export interface ConversationUpload {
  artifact: ArtifactMeta;
  sizeBytes: number | null;
}

/** The saved uploads of the conversation that have a catalog entry, in turn order, each once. */
export function conversationUploads(items: ChatItem[]): ConversationUpload[] {
  const byId = new Map<string, ConversationUpload>();
  for (const it of items) {
    if (it.kind !== "user") continue;
    for (const line of it.uploads) {
      if (line.status === "saved" && line.artifact && !byId.has(line.artifact.artifact_id)) {
        byId.set(line.artifact.artifact_id, { artifact: line.artifact, sizeBytes: line.sizeBytes });
      }
    }
  }
  return [...byId.values()];
}

/** A file size in binary units (147456 bytes is "144 KB"). */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
