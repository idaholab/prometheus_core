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

import { Fragment, useId, useMemo, type ReactNode } from "react";
import { Download } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/Button";
import { SegmentedChoice } from "@/components/ui/SegmentedChoice";
import { Select } from "@/components/ui/Select";
import { Tabs } from "@/components/ui/Tabs";
import { formatBytes } from "@/lib/bytes";
import { ArtifactViewerFrame } from "./ArtifactViewerFrame";
import {
  familyTree,
  familyTreeRecord,
  type ProvenanceView,
  type TreeDepth,
  type TreeDirection,
} from "./provenance/familyTree";
import { ProvenanceGraph } from "./provenance/ProvenanceGraph";
import type { ArtifactRef, LibraryArtifact } from "./types";

export type ArtifactTab = "artifact" | "provenance";

const DIRECTIONS: { value: TreeDirection; label: string }[] = [
  { value: "ancestors", label: "Ancestors" },
  { value: "both", label: "Both" },
  { value: "descendants", label: "Descendants" },
];

const DEPTHS: { value: TreeDepth; label: string }[] = [
  { value: "1", label: "1" },
  { value: "2", label: "2" },
  { value: "all", label: "All" },
];

const PANEL_ID = "artifact-tab";

const LINK =
  "text-xs font-medium text-primary-ink hover:underline focus-visible:outline-2 focus-visible:outline-primary-mark";

/** Label/Caps (Figma): 10px semibold caps, 1.5px apart. */
const CAPS = "text-[10px] leading-[13px] font-semibold tracking-[1.5px] uppercase";

/** A caps section heading over a card (Figma K.1, Label/Caps). */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <h3 className={`m-0 ${CAPS} text-content-muted`}>{title}</h3>
      <dl className="m-0 overflow-hidden rounded-lg border border-line bg-base-200">{children}</dl>
    </section>
  );
}

/** A label and value row in a card (Figma K.1): a 110px label, then the value, named by its label. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex items-center gap-3 border-b border-line px-3.5 py-2.25 text-xs leading-4 last:border-b-0">
      <dt id={id} className="w-27.5 shrink-0 text-xs leading-4 text-content-muted">
        {label}
      </dt>
      <dd
        aria-labelledby={id}
        className="m-0 min-w-0 flex-1 text-xs leading-4 font-medium wrap-break-word text-base-content"
      >
        {children}
      </dd>
    </div>
  );
}

/**
 * Another artifact named in a row: picking it opens it, as picking its card
 * would. One that isn't in the list shows as plain text, as JobLink does, so no
 * link opens an empty panel.
 */
function ArtifactLink({
  artifact,
  knownIds,
  onOpen,
}: {
  artifact: ArtifactRef;
  knownIds: ReadonlySet<string>;
  onOpen: (id: string) => void;
}) {
  if (!knownIds.has(artifact.artifact_id)) return <span>{artifact.name}</span>;
  return (
    <button type="button" onClick={() => onOpen(artifact.artifact_id)} className={`cursor-pointer ${LINK}`}>
      {artifact.name}
    </button>
  );
}

/** The Artifact tab (Figma K.1, K.3): the viewer frame, then the Details card. */
function ArtifactPanel({ artifact }: { artifact: LibraryArtifact }) {
  const { details } = artifact;
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <ArtifactViewerFrame artifact={artifact} />
      <DetailsCard artifact={artifact} details={details} />
    </div>
  );
}

function DetailsCard({
  artifact,
  details,
}: {
  artifact: LibraryArtifact;
  details: LibraryArtifact["details"];
}) {
  return (
    <Section title="Details">
      <Row label="type">{details.format}</Row>
      <Row label="size">{formatBytes(artifact.size_bytes)}</Row>
      <Row label="checksum">
        <span className="font-mono text-xs font-normal">{details.checksum}</span>
      </Row>
      <Row label="scope">{details.scope}</Row>
      <Row label="stored in">{details.stored_in}</Row>
    </Section>
  );
}

/**
 * One step back (what it was made from) and one step forward (which jobs used
 * it and what they produced), as K.1's lineage card. Read out to screen
 * readers beside the family tree, so the lineage isn't only in a drawing.
 */
function LineageRows({
  artifact,
  jobsPath,
  knownIds,
  onOpen,
}: {
  artifact: LibraryArtifact;
  jobsPath: string;
  knownIds: ReadonlySet<string>;
  onOpen: (id: string) => void;
}) {
  const { made_from, used_by, produced } = artifact.lineage;
  const uploaded = artifact.origin.kind === "upload";
  return (
    <Section title="Lineage">
      <Row label="made from">
        {made_from.length === 0 ? (
          uploaded ? (
            `Uploaded by ${artifact.started_by}`
          ) : (
            "No recorded inputs"
          )
        ) : (
          // Plain inline text, so the spaces are real and copied text reads as it shows.
          // Sized here: the base layer sets span font-size, so it isn't inherited.
          <span className="text-xs leading-4">
            {made_from.length} {made_from.length === 1 ? "input" : "inputs"}
            {" · "}
            {made_from.map((input, i) => (
              <Fragment key={input.artifact_id}>
                {i > 0 && ", "}
                <ArtifactLink artifact={input} knownIds={knownIds} onOpen={onOpen} />
              </Fragment>
            ))}
          </span>
        )}
      </Row>
      <Row label="used by">
        {used_by.length === 0 ? (
          "Not used by a job yet"
        ) : (
          <span className="flex flex-col gap-1">
            {used_by.map((job) => (
              <Link key={job.jobId} to={jobsPath} className={LINK}>
                {job.jobId} · {job.label}
              </Link>
            ))}
          </span>
        )}
      </Row>
      <Row label="produced">
        {produced.length === 0 ? (
          "Nothing yet"
        ) : (
          <span className="flex flex-col gap-1">
            {produced.map((output) => (
              <span key={output.artifact_id} className="flex items-baseline justify-between gap-3">
                <ArtifactLink artifact={output} knownIds={knownIds} onOpen={onOpen} />
                {output.pending && (
                  <span className="shrink-0 text-[11px] leading-3.5 font-normal text-content-subtle">
                    pending
                  </span>
                )}
              </span>
            ))}
          </span>
        )}
      </Row>
    </Section>
  );
}

interface ProvenancePanelProps {
  artifact: LibraryArtifact;
  library: readonly LibraryArtifact[];
  view: ProvenanceView;
  onViewChange: (view: ProvenanceView) => void;
  now: number;
  knownIds: ReadonlySet<string>;
  onOpen: (id: string) => void;
  jobsPath: string;
  approvalQueuePath: string;
}

/**
 * The Provenance tab (Figma K.2): which part of the tree shows and how deep,
 * Export record, the family tree, and its rows for screen readers.
 */
function ProvenancePanel({
  artifact,
  library,
  view,
  onViewChange,
  now,
  knownIds,
  onOpen,
  jobsPath,
  approvalQueuePath,
}: ProvenancePanelProps) {
  const { direction, depth } = view;
  const tree = useMemo(
    () => familyTree(library, artifact.artifact_id, direction, depth),
    [library, artifact.artifact_id, direction, depth],
  );
  // A data URL, so the record downloads with no request: it's only what the tree shows.
  const record = JSON.stringify(familyTreeRecord(artifact, tree, direction, depth), null, 2);
  const href = `data:application/json;charset=utf-8,${encodeURIComponent(record)}`;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedChoice
          variant="segmented"
          label="Show"
          options={DIRECTIONS}
          value={direction}
          onChange={(next) => onViewChange({ ...view, direction: next })}
        />
        <Select
          label="Depth"
          icon={<span className={CAPS}>Depth</span>}
          options={DEPTHS}
          value={depth}
          onChange={(next) => onViewChange({ ...view, depth: next })}
          className="w-auto"
        />
        <Button
          label="Export record"
          outline
          size="sm"
          icon={<Download aria-hidden="true" size={14} />}
          download={{ href, filename: `${artifact.artifact_id}-provenance.json` }}
          className="ms-auto"
        />
      </div>
      {/* Keyed by the view: a new direction or depth draws the tree afresh, so React
          Flow fits it to the new layout and a record open on the old one closes. */}
      <ProvenanceGraph
        key={`${direction}:${depth}`}
        tree={tree}
        now={now}
        knownIds={knownIds}
        onOpen={onOpen}
        jobsPath={jobsPath}
        approvalQueuePath={approvalQueuePath}
      />
      {/* Read out beside the tree, and shown while focus is in its controls, so a
          sighted keyboard user sees where focus is (WCAG 2.4.7). */}
      <div className="sr-only focus-within:not-sr-only">
        <LineageRows artifact={artifact} jobsPath={jobsPath} knownIds={knownIds} onOpen={onOpen} />
      </div>
    </div>
  );
}

interface ArtifactTabsProps {
  artifact: LibraryArtifact;
  /** Every artifact, before the filters, so the family tree can follow its lineage. */
  library: readonly LibraryArtifact[];
  tab: ArtifactTab;
  onTabChange: (tab: ArtifactTab) => void;
  /** The family tree's direction and depth, kept as the selection changes. */
  provenanceView: ProvenanceView;
  onProvenanceViewChange: (view: ProvenanceView) => void;
  /** The time a pending decision's wait counts back from. */
  now: number;
  /** Opens another artifact named in its lineage. */
  onOpen: (id: string) => void;
  /** Every artifact's ID: a lineage entry outside them can't open. */
  knownIds: ReadonlySet<string>;
  /** Where a job links to. */
  jobsPath: string;
  /** Where a decision links to. */
  approvalQueuePath: string;
}

/**
 * The Artifact and Provenance tabs under the artifact's header. Both show on
 * every artifact, so the tab row never changes from one artifact to the next.
 * Provenance counts the nodes in the whole family tree.
 */
export function ArtifactTabs({
  artifact,
  library,
  tab,
  onTabChange,
  provenanceView,
  onProvenanceViewChange,
  now,
  onOpen,
  knownIds,
  jobsPath,
  approvalQueuePath,
}: ArtifactTabsProps) {
  const treeSize = useMemo(
    () => familyTree(library, artifact.artifact_id).nodes.length,
    [library, artifact.artifact_id],
  );
  const tabs: { id: ArtifactTab; label: string; count?: number }[] = [
    { id: "artifact", label: "Artifact" },
    { id: "provenance", label: "Provenance", count: treeSize },
  ];
  const label = tabs.find((t) => t.id === tab)?.label;
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <Tabs label="Artifact views" tabs={tabs} selected={tab} onChange={onTabChange} panelId={PANEL_ID} />
      {/* Tabs puts no ids on its tabs, so the panel is named by the selected tab's label */}
      <div id={PANEL_ID} role="tabpanel" aria-label={label} className="min-w-0">
        {tab === "artifact" ? (
          <ArtifactPanel artifact={artifact} />
        ) : (
          <ProvenancePanel
            artifact={artifact}
            library={library}
            view={provenanceView}
            onViewChange={onProvenanceViewChange}
            now={now}
            knownIds={knownIds}
            onOpen={onOpen}
            jobsPath={jobsPath}
            approvalQueuePath={approvalQueuePath}
          />
        )}
      </div>
    </div>
  );
}
