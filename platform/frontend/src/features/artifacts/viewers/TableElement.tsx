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

/**
 * src/features/artifacts/viewers/TableElement.tsx
 *
 * Renders a `table` artifact (render_hint === "table") — CSV / TSV — as a sortable DataTable
 * with a toggle to the raw text. Like `CodeElement`, the body comes from the inline
 * `source` prop or is fetched from the content proxy (see `useArtifactText`), and the
 * card header (name, copy, download) matches it.
 *
 * Only the first MAX_TABLE_ROWS rows are drawn (the footer says so, and Download gives the
 * whole file); sorting still considers every row. Files over MAX_PARSE_CHARS are not
 * parsed at all and open as raw text, so a huge file can't freeze the page.
 */

import { useMemo, useState } from "react";
import { Table as TableIcon } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import type { ViewerProps } from "@/features/artifacts/elements";
import { compareCells, numericColumns, parseDelimited } from "@/lib/table/csv";
import { ArtifactTextCard } from "./ArtifactTextCard";
import { useArtifactText } from "./useArtifactText";

interface TableProps {
  source?: string;
  title?: string;
  url?: string;
  /** Set for TSV; otherwise detected from the content. */
  delimiter?: string;
}

type Mode = "table" | "raw";

export const MAX_TABLE_ROWS = 1000;
const MAX_PARSE_CHARS = 5_000_000;

const fmt = new Intl.NumberFormat("en-US");

export function TableElement({ element }: ViewerProps) {
  const { source = "", title, url = "", delimiter } = (element.props ?? {}) as TableProps;
  const name = title || element.name || "Table";

  const { text, loadState } = useArtifactText(source, url);
  const tooLarge = text.length > MAX_PARSE_CHARS;

  const [chosenMode, setMode] = useState<Mode>("table");
  const mode: Mode = tooLarge ? "raw" : chosenMode;

  const parsed = useMemo(
    () => (tooLarge || !text ? null : parseDelimited(text, delimiter)),
    [text, delimiter, tooLarge],
  );
  // Columns by index, so a blank or repeated header still has a unique id. Every column sorts
  // with compareCells (numbers by value before text, text in natural order); an empty cell's
  // value is undefined, which DataTable sorts last both ways, so compareCells never sees one.
  // The cell draws the source text, so `588.0` keeps its decimal.
  const columns = useMemo<DataTableColumn<string[]>[]>(() => {
    if (!parsed) return [];
    const numeric = numericColumns(parsed.header, parsed.rows);
    return parsed.header.map((label, i): DataTableColumn<string[]> => ({
      id: String(i),
      header: label || "(blank)",
      value: (row) => row[i] || undefined,
      cell: (row) => row[i],
      compare: (a, b) => compareCells(a[i], b[i]),
      sortable: true,
      align: numeric[i] ? "right" : undefined,
      className: numeric[i] ? "tabular-nums" : undefined,
    }));
  }, [parsed]);

  const toggle = !tooLarge && (
    <div className="join" role="group" aria-label="View mode">
      {(["table", "raw"] as const).map((m) => (
        <button
          key={m}
          onClick={() => setMode(m)}
          className={`btn btn-xs join-item ${mode === m ? "btn-active" : ""}`}
          aria-pressed={mode === m}
        >
          {m === "table" ? "Table" : "Raw"}
        </button>
      ))}
    </div>
  );

  return (
    <ArtifactTextCard
      name={name}
      icon={TableIcon}
      url={url}
      text={text}
      loadState={loadState}
      badge={
        parsed && (
          <span className="badge badge-ghost badge-sm font-normal shrink-0">
            {fmt.format(parsed.rows.length)} rows × {parsed.header.length} cols
          </span>
        )
      }
      actions={toggle}
    >
      {tooLarge && (
        <div className="bg-base-100 px-4 py-2 text-xs text-content-subtle border-b border-base-300">
          Too large to show as a table — showing the raw text. Download the file to open it elsewhere.
        </div>
      )}

      {mode === "raw" && (
        <pre className="m-0 overflow-auto max-h-96">
          <code className="block bg-base-100 px-4 py-3 whitespace-pre text-sm leading-5">{text}</code>
        </pre>
      )}

      {mode === "table" && parsed && (
        <>
          <DataTable
            data={parsed.rows}
            columns={columns}
            label={name}
            size="xs"
            zebra
            pinRows
            framed={false}
            uppercaseHeaders={false}
            maxHeight="24rem"
            maxRows={MAX_TABLE_ROWS}
            empty="No rows"
          />
          {parsed.rows.length > MAX_TABLE_ROWS && (
            <div className="bg-base-100 px-4 py-2 text-xs text-content-subtle border-t border-base-300">
              Showing {fmt.format(MAX_TABLE_ROWS)} of {fmt.format(parsed.rows.length)} rows — download for the
              full file.
            </div>
          )}
        </>
      )}
    </ArtifactTextCard>
  );
}

export default TableElement;
