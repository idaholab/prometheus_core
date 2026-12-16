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

import { useRef } from "react";
import { Files, ListFilter, SearchX } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListDetailLayout } from "@/components/ui/ListDetailLayout";
import { SearchInput } from "@/components/ui/SearchInput";
import { Select, type SelectOption } from "@/components/ui/Select";
import { Tabs } from "@/components/ui/Tabs";
import {
  ALL_TYPES,
  ARTIFACT_STATUS_TABS,
  type ArtifactFilters,
  type ArtifactStatusTab,
} from "./artifactLibrary";
import { ArtifactCard } from "./ArtifactCard";
import { ArtifactHeader } from "./ArtifactHeader";
import { ArtifactStatusStrip } from "./ArtifactStatusStrip";
import { ArtifactTabs, type ArtifactTab } from "./ArtifactTabs";
import type { LibraryArtifact } from "./types";

interface LayoutArtifactsProps {
  /**
   * Every artifact's ID, before the filters. None means the empty page, and a
   * lineage entry is a link only when its artifact is here, even if the filters
   * hide it (opening it clears them).
   */
  knownIds: ReadonlySet<string>;
  /** The artifacts the filters let through, in list order. */
  artifacts: readonly LibraryArtifact[];
  /** The search, type filter and status tab. */
  filters: ArtifactFilters;
  onFiltersChange: (filters: ArtifactFilters) => void;
  /** Each status tab's count, after the search and type filter. */
  counts: Record<ArtifactStatusTab, number>;
  /** The type filter's choices: "All types", then the kinds there are. */
  typeOptions: readonly SelectOption[];
  /** The project the artifacts belong to, for the label over the list. */
  projectName: string;
  selectedId?: string;
  onSelect: (id: string) => void;
  /** The open tab, kept as the selection changes: every artifact has both tabs. */
  tab: ArtifactTab;
  onTabChange: (tab: ArtifactTab) => void;
  /** The time the cards' ages and the reviews' waits count back from. */
  now: number;
  /** Where the empty page's buttons, the status strip's Approval Queue link and the Provenance tab's job links go. */
  paths: { conversation: string; workflows: string; jobsConsole: string; approvalQueue: string };
}

/**
 * Artifacts layout (Figma K.1, K.4, K.5): search, the type filter and the
 * status tabs over the artifact list on the left, the selected artifact's
 * header and its Artifact and Provenance tabs on the right; with no match, the
 * K.5 state; with no artifacts, the empty page. Display only; PageArtifacts
 * supplies the data and state.
 */
export function LayoutArtifacts({
  knownIds,
  artifacts,
  filters,
  onFiltersChange,
  counts,
  typeOptions,
  projectName,
  selectedId,
  onSelect,
  tab,
  onTabChange,
  now,
  paths,
}: LayoutArtifactsProps) {
  // Set by a lineage link only: a card click leaves focus on the card.
  const focusHeading = useRef(false);
  // Clear search unmounts its own button, so focus moves to the list instead of falling to the page.
  const list = useRef<HTMLDivElement>(null);

  if (knownIds.size === 0) {
    return (
      <EmptyState
        size="page"
        icon={<Files aria-hidden="true" size={28} strokeWidth={1.5} />}
        title="No artifacts yet"
        hint="Artifacts show up here when an agent produces a file or when someone uploads one to this project. Each one keeps its family tree: what it was made from, what used it, and who approved it."
        actions={
          <>
            <Button label="Start from chat" variant="primary" size="sm" navTo={paths.conversation} />
            <Button label="Browse workflows" outline size="sm" navTo={paths.workflows} />
          </>
        }
      />
    );
  }

  const selected = artifacts.find((artifact) => artifact.artifact_id === selectedId);
  const tabLabel = ARTIFACT_STATUS_TABS.find((t) => t.id === filters.status)!.label;
  const set = (change: Partial<ArtifactFilters>) => onFiltersChange({ ...filters, ...change });

  return (
    <ListDetailLayout
      listLabel="Artifacts"
      detailLabel="Artifact details"
      listWidth={420}
      empty={{
        title: "No artifact selected",
        hint: "Pick one from the list to see it and its family tree.",
        icon: <Files aria-hidden="true" size={24} strokeWidth={1.5} />,
      }}
      // Search, type, tabs and the label row stay pinned; only the cards scroll.
      toolbar={
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-3">
            <div className="flex gap-2">
              <div className="min-w-0 flex-1">
                <SearchInput
                  label="Search artifacts"
                  placeholder="Search artifacts, jobs, or agents"
                  value={filters.query}
                  onChange={(query) => set({ query })}
                />
              </div>
              <Select
                label="Artifact type"
                options={typeOptions}
                value={filters.type}
                onChange={(type) => set({ type })}
                icon={<ListFilter size={14} />}
                className="w-auto shrink-0"
              />
            </div>
            <Tabs
              label="Artifact status"
              tabs={ARTIFACT_STATUS_TABS.map((t) => ({ ...t, count: counts[t.id] }))}
              selected={filters.status}
              onChange={(status) => set({ status })}
              panelId="artifacts-list"
            />
          </div>
          <div className="flex items-center justify-between gap-4 font-mono text-[11px] uppercase">
            <span className="font-mono text-[11px] text-content-muted">
              {artifacts.length === 0 ? "No results" : `${tabLabel} artifacts · ${projectName}`}
            </span>
            <span className="font-mono text-[11px] text-content-subtle">Sort: Newest first</span>
          </div>
        </div>
      }
      list={
        // 4px more than the layout's 16px, for Figma's 20px between the label row and the first card.
        <div className="pt-1">
          <div
            ref={list}
            id="artifacts-list"
            role="tabpanel"
            aria-label={`${tabLabel} artifacts`}
            tabIndex={-1}
            className="outline-none"
          >
            {artifacts.length === 0 ? (
              <EmptyState
                icon={<SearchX aria-hidden="true" size={24} strokeWidth={1.5} />}
                title={
                  filters.query.trim()
                    ? `No artifacts match “${filters.query.trim()}”`
                    : "No matching artifacts"
                }
                hint={
                  // Only talk about a search when there is one: a type and a tab can empty the list too.
                  filters.query.trim()
                    ? `Search looks at file names, descriptions, job IDs and agent names in ${projectName}. Try fewer words, or clear the type filter.`
                    : filters.type !== ALL_TYPES
                      ? `No ${filters.type} artifact has this status. Pick another tab, or clear the type filter.`
                      : `Nothing in ${projectName} has this status yet. Pick another tab.`
                }
                actions={
                  filters.query && (
                    <Button
                      label="Clear search"
                      outline
                      size="sm"
                      onClick={() => {
                        set({ query: "" });
                        list.current?.focus();
                      }}
                    />
                  )
                }
              />
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {artifacts.map((artifact) => (
                  <li key={artifact.artifact_id}>
                    <ArtifactCard
                      artifact={artifact}
                      selected={artifact.artifact_id === selectedId}
                      onSelect={() => onSelect(artifact.artifact_id)}
                      now={now}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      }
      detail={
        selected && (
          // Keyed by artifact, so each one's viewer starts fresh rather than reusing
          // the last one's (a 3D viewer keeps its loaded model).
          <div key={selected.artifact_id} className="flex min-w-0 flex-col gap-5">
            <div className="flex min-w-0 flex-col gap-4">
              <ArtifactHeader artifact={selected} paths={paths} focusOnOpenRef={focusHeading} />
              <ArtifactStatusStrip artifact={selected} now={now} approvalQueuePath={paths.approvalQueue} />
            </div>
            <ArtifactTabs
              artifact={selected}
              tab={tab}
              onTabChange={onTabChange}
              knownIds={knownIds}
              onOpen={(id) => {
                focusHeading.current = true;
                onSelect(id);
              }}
              jobsPath={paths.jobsConsole}
            />
          </div>
        )
      }
    />
  );
}
