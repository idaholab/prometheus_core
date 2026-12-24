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
 * scrolls, right-aligned columns line up on the right, zebra rows stripe, a
 * wrap column wraps, and md cells have F.1's metrics.
 * DataTable.dom.test.tsx covers sorting, search and filters. */
import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { layered, setTheme, THEMES, token } from "@/test/browserColors";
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

/** Loads the app's Geist face, so a test measures text in it, not in a fallback,
 * and fails if the browser has no such face. Call before rendering, then
 * `await document.fonts.ready` after, as StoragePanel.browser.test.tsx does. */
async function loadAppFont() {
  expect(await document.fonts.load('13px "Geist Variable"')).not.toHaveLength(0);
}

/** The opaque color a row paints: the backgrounds from `root` down to the row, layered. */
function paintedRow(row: Element, root: Element): string {
  const layers: string[] = [];
  for (let el: Element | null = row; el && el !== root.parentElement; el = el.parentElement) {
    layers.unshift(getComputedStyle(el).backgroundColor);
  }
  return layered(...layers);
}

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
test("a wide table scrolls inside its card, not the page", async () => {
  await loadAppFont();
  render(
    <div data-testid="page" style={{ display: "flex", width: 400, overflow: "auto" }}>
      <DataTable data={ROWS.slice(0, 3)} columns={WIDE} rowId={(r) => r.id} label="Wide" />
    </div>,
  );
  await document.fonts.ready;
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
test("with maxHeight, the header stays at the top as the body scrolls", async () => {
  await loadAppFont();
  render(
    <DataTable data={ROWS} columns={[NAME, COUNT]} rowId={(r) => r.id} label="Tall" maxHeight="200px" />,
  );
  await document.fonts.ready;
  const table = screen.getByRole("table", { name: "Tall" });
  const scroller = table.parentElement!;
  const header = within(table).getByRole("columnheader", { name: "Name" });

  expect(scroller.getBoundingClientRect().height).toBe(200);
  const top = header.getBoundingClientRect().top;
  scroller.scrollTop = 300;
  expect(scroller.scrollTop).toBe(300);
  expect(header.getBoundingClientRect().top).toBe(top);
  // DaisyUI's table-pin-rows paints the header's background on its row
  expect(getComputedStyle(header.closest("tr")!).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
});

// Behavior: align "right" lines a column's header and cells up on the right
// edge (numbers read down a column), and leaves other columns on the left.
// A sortable right-aligned header puts its arrow on the left, so the label
// still lines up with the numbers below it.
test("a right-aligned column lines its header and cells up on the right", async () => {
  await loadAppFont();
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
  await document.fonts.ready;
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

const FORTY_ROWS: Row[] = Array.from({ length: 40 }, (_, i) => ({
  id: String(i),
  name: `Item ${i}`,
  count: i,
}));
/** A 60-character file name with no spaces, wider than a 320px table on one line. */
const LONG_NAME = "reactor-core-temperature-readings-from-2026-spring-run-a.csv";
const FILE: DataTableColumn<Row> = { id: "file", header: "File", value: () => LONG_NAME, wrap: true };

for (const theme of THEMES) {
  // Behavior: the pinned header (on by default) stays at the scroller's top
  // edge while 40 rows scroll under it, and paints over them.
  test(`the pinned header stays at the scroller's top as the body scrolls (${theme} theme)`, async () => {
    setTheme(theme);
    await loadAppFont();
    render(
      <DataTable
        data={FORTY_ROWS}
        columns={[NAME, COUNT]}
        rowId={(r) => r.id}
        label="Pinned"
        maxHeight="240px"
      />,
    );
    await document.fonts.ready;
    const table = screen.getByRole("table", { name: "Pinned" });
    const scroller = table.parentElement!;
    const header = within(table).getByRole("columnheader", { name: "Name" });

    scroller.scrollTop = 600;
    expect(scroller.scrollTop).toBe(600);
    const box = header.getBoundingClientRect();
    expect(box.top).toBe(scroller.getBoundingClientRect().top);
    // The rows scrolled under the header don't paint over it
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    expect(header.contains(hit)).toBe(true);
  });

  // Behavior: with zebra, rows 1 and 2 paint different backgrounds on the
  // card; without it they paint the same.
  test(`zebra rows alternate their background (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        <DataTable data={ROWS.slice(0, 2)} columns={[NAME]} rowId={(r) => r.id} label="Striped" zebra />
        <DataTable data={ROWS.slice(0, 2)} columns={[NAME]} rowId={(r) => r.id} label="Plain" />
      </>,
    );
    /** The colors rows 1 and 2 paint, each over its card. */
    const painted = (label: string) => {
      const table = screen.getByRole("table", { name: label });
      const card = table.parentElement!.parentElement!;
      return ["Item 0", "Item 1"].map((name) =>
        paintedRow(within(table).getByRole("cell", { name }).closest("tr")!, card),
      );
    };

    const [first, second] = painted("Striped");
    expect(second).not.toBe(first);
    const [plainFirst, plainSecond] = painted("Plain");
    expect(plainSecond).toBe(plainFirst);
  });

  // Behavior: an unframed zebra table inside a base-200 card (the CSV viewer
  // in ArtifactTextCard) still stripes: rows 1 and 2 paint different colors
  // over the card, rather than both showing the card's base-200.
  test(`an unframed zebra table stripes inside a base-200 card (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <div data-testid="card" className="bg-base-200 p-4">
        <DataTable
          data={ROWS.slice(0, 2)}
          columns={[NAME]}
          rowId={(r) => r.id}
          label="Unframed"
          framed={false}
          zebra
        />
      </div>,
    );
    const table = screen.getByRole("table", { name: "Unframed" });
    const card = screen.getByTestId("card");
    const [first, second] = ["Item 0", "Item 1"].map((name) =>
      paintedRow(within(table).getByRole("cell", { name }).closest("tr")!, card),
    );

    expect(getComputedStyle(card).backgroundColor).toBe(token("base-200"));
    expect(second).not.toBe(first);
  });

  // Behavior: a wrap column breaks a long value, even one with no spaces,
  // across lines, so a 320px table doesn't scroll sideways.
  test(`a wrap column wraps a long value instead of widening the table (${theme} theme)`, async () => {
    setTheme(theme);
    await loadAppFont();
    render(
      <div style={{ width: 320 }}>
        <DataTable data={ROWS.slice(0, 1)} columns={[NAME, FILE]} rowId={(r) => r.id} label="Files" />
      </div>,
    );
    await document.fonts.ready;
    const table = screen.getByRole("table", { name: "Files" });
    const scroller = table.parentElement!;

    expect(scroller.scrollWidth).toBeLessThanOrEqual(scroller.clientWidth);
    expect(lines(within(table).getByRole("cell", { name: LONG_NAME }))).toBeGreaterThan(1);
  });
}

// Behavior: the default md size paints F.1's metrics: 13px body text and 20px
// side padding on the cells and the header, a 40px header row and 48px rows.
test("md cells paint F.1's 13px text, 20px side padding, a 40px header and 48px rows", async () => {
  await loadAppFont();
  render(<DataTable data={ROWS.slice(0, 1)} columns={[NAME]} rowId={(r) => r.id} label="Metrics" />);
  await document.fonts.ready;
  const table = screen.getByRole("table", { name: "Metrics" });
  const [headerRow, bodyRow] = within(table).getAllByRole("row");
  const cell = getComputedStyle(within(table).getByRole("cell", { name: "Item 0" }));
  const header = getComputedStyle(within(table).getByRole("columnheader", { name: "Name" }));

  expect(cell.fontSize).toBe("13px");
  expect([cell.paddingLeft, cell.paddingRight]).toEqual(["20px", "20px"]);
  expect([header.paddingLeft, header.paddingRight]).toEqual(["20px", "20px"]);
  expect(headerRow.getBoundingClientRect().height).toBe(40);
  expect(bodyRow.getBoundingClientRect().height).toBe(48);
});
