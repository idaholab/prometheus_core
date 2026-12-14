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

/* DataTable in a real browser, with the app's CSS: a wide table scrolls inside
 * its card instead of widening the page, the header stays put while the body
 * scrolls, and right-aligned columns line up on the right.
 * DataTable.dom.test.tsx covers sorting, search and filters. */
import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { DataTable, type DataTableColumn } from "./DataTable.tsx";

type Row = { id: string; name: string; count: number };
const ROWS: Row[] = Array.from({ length: 30 }, (_, i) => ({
  id: String(i),
  name: `Item ${i}`,
  count: i * 10,
}));
/** The text inside an element, as a range, to measure the text rather than the box. */
function textOf(element: Element): Range {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const text = walker.nextNode()!;
  range.selectNodeContents(text);
  return range;
}

/** How many lines an element's text takes up. */
const lines = (element: Element) =>
  new Set([...textOf(element).getClientRects()].map((rect) => Math.round(rect.top))).size;

const NAME: DataTableColumn<Row> = { id: "name", header: "Name", value: (r) => r.name };
const COUNT: DataTableColumn<Row> = { id: "count", header: "Count", value: (r) => r.count, align: "right" };

/** Twelve columns of long text, far wider than the 400px page below. */
const WIDE: DataTableColumn<Row>[] = Array.from({ length: 12 }, (_, i) => ({
  id: `col${i}`,
  header: `Column number ${i}`,
  value: (r) => `${r.name}, a long value in column ${i}`,
}));

// Behavior: in a narrow flex layout (a page beside a sidebar), a table wider
// than its space scrolls sideways inside its own card. The page doesn't get a
// horizontal scrollbar, and the card doesn't grow past its space.
test("a wide table scrolls inside its card, not the page", () => {
  render(
    <div data-testid="page" style={{ display: "flex", width: 400, overflow: "auto" }}>
      <DataTable data={ROWS.slice(0, 3)} columns={WIDE} rowId={(r) => r.id} label="Wide" />
    </div>,
  );
  const page = screen.getByTestId("page");
  const table = screen.getByRole("table", { name: "Wide" });
  const scroller = table.parentElement!;
  const card = scroller.parentElement!;

  expect(page.scrollWidth).toBe(page.clientWidth);
  expect(card.getBoundingClientRect().width).toBeLessThanOrEqual(400);
  expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth);

  // Cells don't wrap to fit: a long value stays on one line
  const cell = within(table).getByText("Item 0, a long value in column 0");
  expect(lines(cell)).toBe(1);
});

// Behavior: with maxHeight, the body scrolls under the header, which stays at
// the top of the card, opaque, so rows don't show through it.
test("with maxHeight, the header stays at the top as the body scrolls", () => {
  render(
    <DataTable data={ROWS} columns={[NAME, COUNT]} rowId={(r) => r.id} label="Tall" maxHeight="200px" />,
  );
  const table = screen.getByRole("table", { name: "Tall" });
  const scroller = table.parentElement!;
  const header = within(table).getByRole("columnheader", { name: "Name" });

  expect(scroller.getBoundingClientRect().height).toBe(200);
  const top = header.getBoundingClientRect().top;
  scroller.scrollTop = 300;
  expect(scroller.scrollTop).toBe(300);
  expect(header.getBoundingClientRect().top).toBe(top);
  expect(getComputedStyle(header).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
});

// Behavior: align "right" lines a column's header and cells up on the right
// edge (numbers read down a column), and leaves other columns on the left.
// A sortable right-aligned header puts its arrow on the left, so the label
// still lines up with the numbers below it.
test("a right-aligned column lines its header and cells up on the right", () => {
  render(
    <div style={{ width: 600 }}>
      <DataTable
        data={ROWS.slice(0, 3)}
        columns={[NAME, { ...COUNT, sortable: true }]}
        rowId={(r) => r.id}
        label="Aligned"
      />
    </div>,
  );
  const table = screen.getByRole("table", { name: "Aligned" });
  const rightGap = (outer: Element, inner: Element | Range) =>
    outer.getBoundingClientRect().right - inner.getBoundingClientRect().right;
  const leftGap = (outer: Element, inner: Element | Range) =>
    inner.getBoundingClientRect().left - outer.getBoundingClientRect().left;

  const countHeader = within(table).getByRole("columnheader", { name: "Count" });
  const countCell = within(table).getByRole("cell", { name: "20" });
  const nameHeader = within(table).getByRole("columnheader", { name: "Name" });
  const nameCell = within(table).getByRole("cell", { name: "Item 2" });
  const padding = Number.parseFloat(getComputedStyle(countCell).paddingRight);

  // The Count label (its text, not its arrow) and the numbers end at the padding edge
  expect(rightGap(countHeader, textOf(countHeader))).toBeCloseTo(padding, 0);
  expect(rightGap(countCell, textOf(countCell))).toBeCloseTo(padding, 0);
  // and the Name column starts at its left padding edge
  expect(leftGap(nameHeader, textOf(nameHeader))).toBeCloseTo(padding, 0);
  expect(leftGap(nameCell, textOf(nameCell))).toBeCloseTo(padding, 0);
});

for (const theme of THEMES) {
  // Behavior: the sorted column's arrow paints in full-strength text and the
  // unsorted columns' arrows stay subtle, so the active sort stands out.
  test(`the sorted column's arrow stands out from the unsorted ones (${theme} theme)`, async () => {
    setTheme(theme);
    const columns = [NAME, COUNT].map((col) => ({ ...col, sortable: true }));
    render(<DataTable data={ROWS} columns={columns} rowId={(r) => r.id} label="Sorted" />);
    const header = (name: string) => screen.getByRole("columnheader", { name });
    const arrowColor = (name: string) =>
      getComputedStyle(within(header(name)).getByTestId("sort-icon")).color;

    expect(arrowColor("Name")).toBe(token("content-subtle"));
    within(header("Name")).getByRole("button", { name: "Name" }).click();
    await expect.poll(() => arrowColor("Name")).toBe(token("base-content"));
    expect(arrowColor("Count")).toBe(token("content-subtle"));
  });
}
