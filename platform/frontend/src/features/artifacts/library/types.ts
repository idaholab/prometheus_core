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

import type { ArtifactMeta } from "@/lib/api/types";

/**
 * The job step that made an artifact (Figma K.2's agent run). The optional
 * fields fill in the run's popover when the job reports them.
 */
export interface ArtifactRun {
  kind: "job";
  jobId: string;
  agent: string;
  /** The step in the job's workflow, from 1. */
  step?: number;
  /** The run's settings in a line, e.g. "grid 0.5 m · clearance 1.5 m". */
  parameters?: string;
  /** The container image the agent ran in, shortened, e.g. "img 4f2a…9c1e". */
  image?: string;
  /** How long the step took, e.g. "11m 42s". */
  duration?: string;
}

/** How a library artifact came to be: made by a job, or uploaded by someone. */
export type ArtifactOrigin = ArtifactRun | { kind: "upload"; by: string };

/**
 * Where the artifact stands on review (Figma K.1, K.3). A job's output waits
 * on a checkpoint until someone approves it in the Approval Queue; an upload
 * needs no review.
 */
export type ArtifactReview =
  | {
      status: "pending";
      /** The Approval Queue checkpoint, e.g. "CKP-8852". */
      checkpoint: string;
      /** Who can approve it, e.g. "Reviewers · MARVEL". */
      assigned_to: string;
      /** ISO time the checkpoint was raised, so the wait can count from it. */
      raised_at: string;
    }
  | { status: "approved"; checkpoint: string; by: string; /** ISO time. */ at: string }
  | { status: "uploaded" };

/** The Artifact tab's Details card (Figma K.1). */
export interface ArtifactDetails {
  /** The format and what it holds, e.g. "IFC 4 · building model". */
  format: string;
  /** Shortened for display, e.g. "sha256 7c1e…a04f". */
  checksum: string;
  /** e.g. "Project · MARVEL". */
  scope: string;
  /** e.g. "DeepLynx · MARVEL files". */
  stored_in: string;
}

/** Another artifact named in a lineage row. */
export interface ArtifactRef {
  artifact_id: string;
  name: string;
}

/**
 * One step back and one step forward (Figma K.1 lineage card), which the
 * Provenance tab reads out to screen readers beside the family tree.
 */
export interface ArtifactLineage {
  /** The artifacts it was made from; none for an upload. */
  made_from: ArtifactRef[];
  /** Jobs that took it as an input. */
  used_by: { jobId: string; label: string }[];
  /** Artifacts those jobs made from it; `pending` while one waits on a review. */
  produced: (ArtifactRef & { pending?: boolean })[];
}

/**
 * One artifact in the Artifacts library (Figma K.1). The API's ArtifactMeta,
 * plus what the library shows that ArtifactMeta doesn't carry yet: its size,
 * where it came from, who started it, its details, its lineage and its review. Placeholder data has this shape, so
 * real data can replace it without changing the components.
 */
export interface LibraryArtifact extends ArtifactMeta {
  size_bytes: number;
  origin: ArtifactOrigin;
  /** The person who started the job, or who uploaded the file. */
  started_by: string;
  /** ISO time, so the list can sort newest first. */
  created_at: string;
  details: ArtifactDetails;
  lineage: ArtifactLineage;
  review: ArtifactReview;
  /**
   * Set when no file is behind it here, so the viewer and Download are left
   * out: a placeholder in a production build, which carries no sample files.
   */
  no_file?: boolean;
}
