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

import { useMemo, useState, type ReactNode } from "react";
import {
  columnFilteringFeature,
  createFilteredRowModel,
  createSortedRowModel,
  filterFn_includesString,
  globalFilteringFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_datetime,
  sortFn_text,
  tableFeatures,
  useTable,
  type ColumnDef,
  type ColumnFiltersState,
  type RowData,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { dataTableClasses, type DataTableSize } from "./dataTableStyle";

/* Cells don't wrap unless their column says so: a table too wide for its
 * container scrolls sideways inside the card instead of squashing its columns. */
const TD_NOWRAP = "whitespace-nowrap";
const TD_WRAP = "whitespace-normal [overflow-wrap:anywhere]";

export type CellValue = string | number | null | undefined;

/* TanStack Table 9 only bundles the features a table registers. Sorting picks
 * a sort function from the column's values, as v8 did by default, so the ones
 * it can pick are registered here. */
const features = tableFeatures({
  columnFilteringFeature,
  globalFilteringFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  filterFns: { includesString: filterFn_includesString },
  sortFns: { alphanumeric: sortFn_alphanumeric, text: sortFn_text, datetime: sortFn_datetime },
});

export interface DataTableColumn<T> {
  /** Unique per table; also the key for `columnFilters` and `defaultSort`. */
  id: string;
  /** Header text. Omit for an unlabelled column such as row actions. */
  header?: string;
  /**
   * The cell's plain value, used for sorting, search and `columnFilters`, and
   * drawn as text when there is no `cell`. Columns without one can't be sorted,
   * searched or filtered.
   */
  value?: (row: T) => CellValue;
  /**
   * Custom cell content (badges, links, buttons). DataTable calls it as a plain
   * function while it renders, so it must not call hooks; put stateful UI in a
   * component and return that component.
   */
  cell?: (row: T) => ReactNode;
  sortable?: boolean;
  /**
   * Ascending comparator for this column's sort; DataTable reverses it for
   * descending. Rows whose `value()` is undefined still sort last. Without it,
   * TanStack picks a text or alphanumeric sort from the column's values.
   */
  compare?: (a: T, b: T) => number;
  align?: "left" | "right";
  /** Classes for this column's cells, e.g. `font-semibold text-base-content` for F.1's name column. */
  className?: string;
  /** Let long values, such as file names, wrap inside the cell instead of widening the table. */
  wrap?: boolean;
}

interface DataTableProps<T> {
  data: T[];
  columns: DataTableColumn<T>[];
  /** Stable row key; defaults to the row index. */
  rowId?: (row: T) => string;
  /** Case-insensitive search across every column with a `value`, e.g. from a SearchInput. */
  search?: string;
  /**
   * Exact-match filters by column id, e.g. from a role dropdown or FilterChips.
   * An undefined or empty value means no filter on that column ("All").
   */
  columnFilters?: Record<string, string | undefined>;
  defaultSort?: { id: string; desc?: boolean };
  /** Shown when `data` is empty. */
  empty?: ReactNode;
  /** Shown when rows exist but search or filters hide them all. */
  noMatches?: ReactNode;
  /** Caps the height (any CSS length); the body scrolls under a sticky header. */
  maxHeight?: string;
  /** Accessible name for the table. */
  label?: string;
  /** DaisyUI's `table-{size}`; `md` is F.1's metrics. */
  size?: DataTableSize;
  /** Stripe every other row (DaisyUI's `table-zebra`). */
  zebra?: boolean;
  /** Keep the header at the top while the body scrolls (DaisyUI's `table-pin-rows`). */
  pinRows?: boolean;
  /** Draw F.1's rounded card around the table. Pass false for a table inside a card. */
  framed?: boolean;
  /** Draw at most this many rows; sorting and filtering still see every row. */
  maxRows?: number;
  /** F.1's uppercase header labels. Pass false when the labels are data, such as a CSV's column names. */
  uppercaseHeaders?: boolean;
}

/**
 * App-wide data table styled after Figma F.1, with sorting and filtering from
 * TanStack Table (headless, so the markup and look are ours). Search and filter
 * controls live outside the table; pass their values in as `search` and
 * `columnFilters`.
 *
 * Every other screen draws its tables with this component (src/test/sharedTables.test.ts),
 * except chat Markdown: react-markdown hands over finished cells, so Markdown.tsx
 * draws its own `<table>` with the same classes from `dataTableClasses()`.
 */
export function DataTable<T extends RowData>({
  data,
  columns,
  rowId,
  search = "",
  columnFilters,
  defaultSort,
  empty = "No rows yet.",
  noMatches = "No matching rows.",
  maxHeight,
  label,
  size = "md",
  zebra = false,
  pinRows = true,
  framed = true,
  maxRows,
  uppercaseHeaders = true,
}: DataTableProps<T>) {
  const [sorting, setSorting] = useState<SortingState>(
    defaultSort ? [{ id: defaultSort.id, desc: !!defaultSort.desc }] : [],
  );

  const columnDefs = useMemo<ColumnDef<typeof features, T>[]>(
    () =>
      columns.map((col) => ({
        id: col.id,
        header: col.header ?? "",
        // TanStack only puts undefined last when sorting, so null becomes undefined.
        accessorFn: col.value ? (row: T) => col.value!(row) ?? undefined : undefined,
        enableSorting: !!col.sortable && !!col.value,
        enableGlobalFilter: !!col.value,
        enableColumnFilter: !!col.value,
        filterFn: (row, columnId, wanted: string) => String(row.getValue(columnId) ?? "") === wanted,
        sortUndefined: "last",
        // TanStack sorts a column whose first value is a number descending first;
        // every column sorts ascending first here.
        sortDescFirst: false,
        // Only when given: an explicit undefined would replace TanStack's "auto" default
        ...(col.compare && { sortFn: (ra, rb) => col.compare!(ra.original, rb.original) }),
        meta: col,
      })),
    [columns],
  );

  const filters = useMemo<ColumnFiltersState>(
    () =>
      Object.entries(columnFilters ?? {})
        .filter(([, value]) => value)
        .map(([id, value]) => ({ id, value })),
    [columnFilters],
  );

  const table = useTable({
    features,
    data,
    columns: columnDefs,
    state: { sorting, globalFilter: search.trim(), columnFilters: filters },
    onSortingChange: setSorting,
    getRowId: rowId ? (row) => rowId(row) : undefined,
    globalFilterFn: "includesString",
  });

  // Sliced after sorting and filtering, so a sort ranks every row, not only the drawn ones
  const allRows = table.getRowModel().rows;
  const rows = maxRows === undefined ? allRows : allRows.slice(0, maxRows);
  const classes = dataTableClasses(size, { uppercaseHeaders });
  const tableClasses = [classes.table, zebra && "table-zebra", pinRows && "table-pin-rows"]
    .filter(Boolean)
    .join(" ");
  const columnOf = (meta: unknown) => meta as DataTableColumn<T>;

  return (
    // min-w-0 lets the card shrink inside a flex or grid parent, so a wide table
    // scrolls here rather than widening the page.
    <div className={`w-full min-w-0${framed ? ` overflow-hidden ${classes.frame}` : ""}`}>
      {/* bg-base-100 here too, so zebra's base-200 stripes show when an unframed
          table sits in a base-200 card, such as the artifact viewer's */}
      <div className="overflow-auto bg-base-100" style={maxHeight ? { maxHeight } : undefined}>
        <table className={tableClasses} aria-label={label}>
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header) => {
                  const col = columnOf(header.column.columnDef.meta);
                  const sorted = header.column.getIsSorted();
                  const sortable = header.column.getCanSort();
                  // A sortable column that isn't sorted says so; one that can't be sorted has no aria-sort
                  const direction = sorted === "asc" ? "ascending" : "descending";
                  const ariaSort = sorted ? direction : sortable ? "none" : undefined;
                  const right = col.align === "right";
                  return (
                    <th
                      key={header.id}
                      className={`${classes.th}${right ? " text-right" : ""}`}
                      aria-sort={ariaSort}
                    >
                      {sortable ? (
                        <button
                          type="button"
                          // The header text stays the button's name; the title only adds a hover hint
                          title={`Sort by ${col.header}`}
                          className={`inline-flex items-center gap-1 hover:text-base-content${uppercaseHeaders ? " uppercase" : ""}${right ? " flex-row-reverse" : ""}`}
                          onClick={header.column.getToggleSortingHandler()}
                        >
                          {col.header}
                          {/* The sorted column's arrow is full strength, so the active sort stands out
                              from the unsorted columns' subtle double arrow */}
                          {sorted === "asc" ? (
                            <ArrowUp
                              size={10}
                              aria-hidden
                              data-testid="sort-icon"
                              className="text-base-content"
                            />
                          ) : sorted === "desc" ? (
                            <ArrowDown
                              size={10}
                              aria-hidden
                              data-testid="sort-icon"
                              className="text-base-content"
                            />
                          ) : (
                            <ArrowUpDown size={10} aria-hidden data-testid="sort-icon" />
                          )}
                        </button>
                      ) : (
                        col.header
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className={classes.tr}>
                {row.getAllCells().map((cell) => {
                  const col = columnOf(cell.column.columnDef.meta);
                  const tdClass = [
                    classes.td,
                    col.wrap ? TD_WRAP : TD_NOWRAP,
                    col.align === "right" && "text-right",
                    col.className,
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <td key={cell.id} className={tdClass}>
                      {/* Called as a function, not handed to flexRender: flexRender mounts a
                          function as a component, and a caller that builds its columns on each
                          render would give it a new type each time, so React would remount the
                          cell and a row button would lose focus when clicked. */}
                      {col.cell ? col.cell(row.original) : (col.value?.(row.original) ?? "")}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Outside the scroller, so it centres in the card rather than across a
          table that may be wider than the screen. */}
      {allRows.length === 0 && (
        <p className="m-0 px-5 py-8 text-center text-xs text-content-subtle">
          {data.length === 0 ? empty : noMatches}
        </p>
      )}
    </div>
  );
}
