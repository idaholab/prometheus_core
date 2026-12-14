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

/** How a library artifact came to be: made by a job, or uploaded by someone. */
export type ArtifactOrigin = { kind: "job"; jobId: string; agent: string } | { kind: "upload"; by: string };

/**
 * One artifact in the Artifacts library (Figma K.1). The API's ArtifactMeta,
 * plus what the library shows that ArtifactMeta doesn't carry yet: its size,
 * where it came from and who started it. Placeholder data has this shape, so
 * real data can replace it without changing the components.
 */
export interface LibraryArtifact extends ArtifactMeta {
  size_bytes: number;
  origin: ArtifactOrigin;
  /** The person who started the job, or who uploaded the file. */
  started_by: string;
  /** ISO time, so the list can sort newest first. */
  created_at: string;
}
