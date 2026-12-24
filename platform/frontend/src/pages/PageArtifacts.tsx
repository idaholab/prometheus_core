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
import { useSearchParams } from "react-router";
import { PATHS } from "@/app/paths";
import {
  DEFAULT_PROVENANCE_VIEW,
  filterArtifacts,
  filtersFromQuery,
  LayoutArtifacts,
  queryFromFilters,
  searchArtifacts,
  sortNewestFirst,
  statusCounts,
  typeOptions,
  type ArtifactFilters,
  type ArtifactTab,
  type LibraryArtifact,
  type ProvenanceView,
} from "@/features/artifacts";
import { useBranding, usePageHeader } from "@/features/shell";
import { placeholderArtifacts } from "./artifactsPlaceholders";

interface PageArtifactsProps {
  /** For tests; the page shows the placeholder artifacts. */
  artifacts?: readonly LibraryArtifact[];
  /** For tests: the time the cards' ages count back from. */
  now?: number;
}

/**
 * Artifacts section page: owns the artifacts, their order, the search, type
 * filter and status tab (kept in the URL query, so a filtered view can be
 * linked and survives a reload), the selection and the open tab, and the page
 * header. Layout lives in LayoutArtifacts; the placeholder artifacts in
 * artifactsPlaceholders.ts.
 */
export function PageArtifacts({ artifacts: given, now: givenNow }: PageArtifactsProps) {
  usePageHeader({ title: "Artifacts" });
  const { projectName } = useBranding();

  // Fixed for the page's life, so the ages don't shift while it's open.
  const [now] = useState(() => givenNow ?? Date.now());
  const artifacts = useMemo(() => sortNewestFirst(given ?? placeholderArtifacts(now)), [given, now]);
  const [searchParams, setSearchParams] = useSearchParams();
  const types = typeOptions(artifacts);
  const parsed = filtersFromQuery(searchParams);
  // A type no artifact has (an old link, a typo) falls back to "All types", as an unknown status does.
  const filters = types.some((o) => o.value === parsed.type) ? parsed : { ...parsed, type: types[0].value };
  // Counts follow the search and type filter, so a tab never promises artifacts the list won't show.
  const searched = searchArtifacts(artifacts, filters);
  const visible = filterArtifacts(artifacts, filters);
  const [selectedId, setSelectedId] = useState<string | undefined>(() => visible[0]?.artifact_id);
  const [tab, setTab] = useState<ArtifactTab>("artifact");
  const [provenanceView, setProvenanceView] = useState<ProvenanceView>(DEFAULT_PROVENANCE_VIEW);

  const setFilters = (next: ArtifactFilters) => {
    // Typing replaces the history entry rather than adding one per key.
    setSearchParams(queryFromFilters(next), { replace: true });
    // A selection the filters hide clears, so the detail never shows an artifact the list doesn't.
    if (selectedId && !filterArtifacts(artifacts, next).some((a) => a.artifact_id === selectedId)) {
      setSelectedId(undefined);
    }
  };

  return (
    <LayoutArtifacts
      library={artifacts}
      artifacts={visible}
      filters={filters}
      onFiltersChange={setFilters}
      counts={statusCounts(searched)}
      typeOptions={types}
      projectName={projectName}
      selectedId={selectedId}
      onSelect={(id) => {
        // A lineage link can open an artifact the filters hide: clear them so it shows.
        if (!visible.some((a) => a.artifact_id === id))
          setSearchParams(new URLSearchParams(), { replace: true });
        setSelectedId(id);
      }}
      tab={tab}
      onTabChange={setTab}
      provenanceView={provenanceView}
      onProvenanceViewChange={setProvenanceView}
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
