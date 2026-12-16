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

import { useMemo, useState } from "react";
import { PATHS } from "@/app/paths";
import {
  LayoutArtifacts,
  sortNewestFirst,
  type ArtifactTab,
  type LibraryArtifact,
} from "@/features/artifacts";
import { usePageHeader } from "@/features/shell";
import { placeholderArtifacts } from "./artifactsPlaceholders";

interface PageArtifactsProps {
  /** For tests; the page shows the placeholder artifacts. */
  artifacts?: readonly LibraryArtifact[];
  /** For tests: the time the cards' ages count back from. */
  now?: number;
}

/**
 * Artifacts section page: owns the artifacts, their order, the selection and
 * the open tab, and the page header. Layout lives in LayoutArtifacts; the placeholder
 * artifacts in artifactsPlaceholders.ts.
 */
export function PageArtifacts({ artifacts: given, now: givenNow }: PageArtifactsProps) {
  usePageHeader({ title: "Artifacts" });

  // Fixed for the page's life, so the ages don't shift while it's open.
  const [now] = useState(() => givenNow ?? Date.now());
  const artifacts = useMemo(() => sortNewestFirst(given ?? placeholderArtifacts(now)), [given, now]);
  const [selectedId, setSelectedId] = useState<string | undefined>(() => artifacts[0]?.artifact_id);
  const [tab, setTab] = useState<ArtifactTab>("artifact");

  return (
    <LayoutArtifacts
      artifacts={artifacts}
      selectedId={selectedId}
      onSelect={setSelectedId}
      tab={tab}
      onTabChange={setTab}
      now={now}
      paths={{
        conversation: PATHS.home,
        workflows: PATHS.workflows,
        jobsConsole: PATHS.jobsConsole,
        approvalQueue: PATHS.approvalQueue,
      }}
    />
  );
}
