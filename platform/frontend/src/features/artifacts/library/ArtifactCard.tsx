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

import { Box, File, Upload } from "lucide-react";
import { ListCard } from "@/components/ui/ListCard";
import { Tag } from "@/components/ui/Tag";
import { ageText, isModel, kindLabel, metaLine, reviewPill, sourceLine } from "./artifactLibrary";
import type { LibraryArtifact } from "./types";

interface ArtifactCardProps {
  artifact: LibraryArtifact;
  selected: boolean;
  onSelect: () => void;
  /** The time the age counts back from, fixed for the page's life. */
  now: number;
}

/**
 * An artifact in the Artifacts list (Figma K.1, K.3): a ListCard with its
 * review status, type tag, source, size and age. One waiting on a review gets
 * the warning card.
 */
export function ArtifactCard({ artifact, selected, onSelect, now }: ArtifactCardProps) {
  const Icon = artifact.origin.kind === "upload" ? Upload : isModel(artifact) ? Box : File;

  return (
    <ListCard
      title={artifact.name}
      icon={<Icon size={16} />}
      meta={metaLine(artifact)}
      status={reviewPill(artifact.review)}
      tone={artifact.review.status === "pending" ? "warning" : "neutral"}
      selected={selected}
      onSelect={onSelect}
    >
      {/* Sizes go on each span: the base layer sets span font-size, so it isn't inherited. */}
      <span className="flex w-full min-w-0 items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2">
          <Tag label={kindLabel(artifact)} />
          <span className="min-w-0 truncate text-[10px] font-medium text-content-muted">
            {sourceLine(artifact)}
          </span>
        </span>
        <span className="shrink-0 text-[11px] text-content-subtle">{ageText(artifact.created_at, now)}</span>
      </span>
    </ListCard>
  );
}
