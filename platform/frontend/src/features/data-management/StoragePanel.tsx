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

import { Fragment, type ReactNode } from "react";
import { FileText } from "lucide-react";
import type { ArtifactType } from "./store/dataManagement";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { FilterChips } from "@/components/ui/FilterChips";
import { ALL } from "@/lib/listFilter";

/** One artifact row with its size already formatted for display. */
export interface ArtifactRow {
  id: string;
  name: string;
  agent: string;
  runId: string;
  size: string;
  created: string;
}

interface Props {
  usedLabel: string;
  totalLabel: string;
  percent: number;
  artifacts: ArtifactRow[];
  /** The selected chip id: ALL or an artifact type. */
  selectedType: string;
  onSelectType: (type: string) => void;
  /** True when artifacts exist but none has the selected type. */
  noMatches: boolean;
}

/** The category chips; each id is an artifact category (the placeholder `type`), ALL for every category. */
const CHIPS: { id: typeof ALL | ArtifactType; label: string }[] = [
  { id: ALL, label: "All" },
  { id: "report", label: "Reports" },
  { id: "mesh", label: "Meshes" },
  { id: "result", label: "Results" },
];

/**
 * The text with a `<wbr>` after each `_`, `-`, `.` and `/`, so a wrapping cell breaks a long
 * name there (or at a space) before it breaks inside a word. `<wbr>` adds no text, so the
 * accessible name stays the same.
 */
function breakAfterSeparators(text: string): ReactNode {
  // A character loop rather than a lookbehind split, which Safari before 16.4 cannot parse.
  const parts = [""];
  for (const char of text) {
    parts[parts.length - 1] += char;
    if ("_-./".includes(char)) parts.push("");
  }
  // A trailing separator leaves an empty last part, which needs no break before it
  return parts.filter(Boolean).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}

const COLUMNS: DataTableColumn<ArtifactRow>[] = [
  {
    id: "name",
    header: "Artifact Name",
    value: (row) => row.name,
    wrap: true,
    cell: (row) => (
      <span className="flex items-start gap-2">
        <span className="shrink-0 text-accent">
          <FileText size={14} aria-hidden="true" />
        </span>
        <span>{breakAfterSeparators(row.name)}</span>
      </span>
    ),
  },
  {
    id: "agent",
    header: "Generating Agent",
    value: (row) => row.agent,
    wrap: true,
    cell: (row) => breakAfterSeparators(row.agent),
  },
  {
    id: "run",
    header: "Run ID",
    value: (row) => row.runId,
    cell: (row) => (
      <button type="button" className="link link-primary font-mono">
        {row.runId}
      </button>
    ),
  },
  { id: "size", header: "Size", value: (row) => row.size },
  { id: "created", header: "Created", value: (row) => row.created },
];

/**
 * The artifact storage bar and the generated artifacts registry. Props only;
 * the chips report the selected artifact type, and the run IDs do nothing yet.
 */
export function StoragePanel({
  usedLabel,
  totalLabel,
  percent,
  artifacts,
  selectedType,
  onSelectType,
  noMatches,
}: Props) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="card min-w-0 bg-base-200 border border-base-300">
        <div className="card-body gap-2.5 p-4">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-content-subtle">ARTIFACT STORAGE PERSISTENCE</span>
            <span className="font-mono text-xs text-base-content">
              {usedLabel} / {totalLabel} USED ({percent}%)
            </span>
          </div>
          <progress
            className="progress progress-primary w-full"
            value={percent}
            max={100}
            aria-label="Artifact storage used"
          />
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-content-subtle">GENERATED ARTIFACTS REGISTRY</span>
          <FilterChips chips={CHIPS} selected={selectedType} label="Artifact types" onSelect={onSelectType} />
        </div>
        <DataTable
          columns={COLUMNS}
          data={artifacts}
          rowId={(row) => row.id}
          label="Generated artifacts"
          empty={noMatches ? "No matching artifacts." : undefined}
        />
      </div>
    </div>
  );
}
