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

import { Fragment, useId, type ReactNode } from "react";
import { Link } from "react-router";
import { Tabs } from "@/components/ui/Tabs";
import { formatBytes } from "@/lib/bytes";
import { ArtifactViewerFrame } from "./ArtifactViewerFrame";
import type { ArtifactRef, LibraryArtifact } from "./types";

export type ArtifactTab = "artifact" | "provenance";

const TABS: { id: ArtifactTab; label: string }[] = [
  { id: "artifact", label: "Artifact" },
  { id: "provenance", label: "Provenance" },
];

const PANEL_ID = "artifact-tab";

const LINK =
  "text-xs font-medium text-primary-ink hover:underline focus-visible:outline-2 focus-visible:outline-primary-mark";

/** A caps section heading over a card (Figma K.1, Label/Caps). */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <h3 className="m-0 text-[10px] leading-[13px] font-semibold tracking-[1.5px] uppercase text-content-muted">
        {title}
      </h3>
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
 * The Provenance tab: one step back (what it was made from) and one step
 * forward (which jobs used it and what they produced), as K.1's lineage card.
 * The family tree replaces it in PPLT-549.
 */
function ProvenancePanel({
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

interface ArtifactTabsProps {
  artifact: LibraryArtifact;
  tab: ArtifactTab;
  onTabChange: (tab: ArtifactTab) => void;
  /** Opens another artifact named in its lineage. */
  onOpen: (id: string) => void;
  /** The listed artifacts' IDs: a lineage entry outside them can't open. */
  knownIds: ReadonlySet<string>;
  /** Where a "used by" job links to. */
  jobsPath: string;
}

/**
 * The Artifact and Provenance tabs under the artifact's header. Both show on
 * every artifact, so the tab row never changes from one artifact to the next.
 */
export function ArtifactTabs({ artifact, tab, onTabChange, onOpen, knownIds, jobsPath }: ArtifactTabsProps) {
  const label = TABS.find((t) => t.id === tab)?.label;
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <Tabs label="Artifact views" tabs={TABS} selected={tab} onChange={onTabChange} panelId={PANEL_ID} />
      {/* Tabs puts no ids on its tabs, so the panel is named by the selected tab's label */}
      <div id={PANEL_ID} role="tabpanel" aria-label={label} className="min-w-0">
        {tab === "artifact" ? (
          <ArtifactPanel artifact={artifact} />
        ) : (
          <ProvenancePanel artifact={artifact} jobsPath={jobsPath} knownIds={knownIds} onOpen={onOpen} />
        )}
      </div>
    </div>
  );
}
