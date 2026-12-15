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

import { useMemo, useRef } from "react";
import { Files } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListDetailLayout } from "@/components/ui/ListDetailLayout";
import { ArtifactCard } from "./ArtifactCard";
import { ArtifactHeader } from "./ArtifactHeader";
import { ArtifactStatusStrip } from "./ArtifactStatusStrip";
import { ArtifactTabs, type ArtifactTab } from "./ArtifactTabs";
import type { LibraryArtifact } from "./types";

interface LayoutArtifactsProps {
  /** In list order. */
  artifacts: readonly LibraryArtifact[];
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
 * Artifacts layout (Figma K.1, K.4): the artifact list on the left, the
 * selected artifact's header and its Artifact and Provenance tabs on the right; or, with no artifacts, the empty page.
 * Display only; PageArtifacts supplies the data and state.
 */
export function LayoutArtifacts({
  artifacts,
  selectedId,
  onSelect,
  tab,
  onTabChange,
  now,
  paths,
}: LayoutArtifactsProps) {
  // Set by a lineage link only: a card click leaves focus on the card.
  const focusHeading = useRef(false);
  const knownIds = useMemo(() => new Set(artifacts.map((artifact) => artifact.artifact_id)), [artifacts]);

  if (artifacts.length === 0) {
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

  return (
    <ListDetailLayout
      listLabel="Artifacts"
      detailLabel="Artifact details"
      listWidth={420}
      empty={{ title: "No artifact selected", hint: "Select an artifact to see its details." }}
      list={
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
