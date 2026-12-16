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

/* DataTable as a user meets it: headers and rows, sorting by clicking a header,
 * search and filters, the messages for an empty or filtered-out table, and its
 * height cap. How it scrolls inside a narrow page, and right-aligned columns,
 * are in DataTable.browser.test.tsx. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ComponentProps } from "react";
import { describe, expect, test } from "vitest";
import { DataTable } from "./DataTable.tsx";
import { dataTableClasses } from "./dataTableStyle.ts";

type Person = { id: string; name: string; role: string; seen: string | null };
const PEOPLE: Person[] = [
  { id: "1", name: "Sarah Chen", role: "reviewer", seen: "2026-10-03" },
  { id: "2", name: "Aris Thorne", role: "analyst", seen: null },
  { id: "3", name: "Elena Rostova", role: "reviewer", seen: "2026-10-05" },
];
const COLUMNS = [
  { id: "name", header: "Name", value: (p: Person) => p.name, sortable: true },
  // A custom cell, and not sortable: it gets no sort button
  { id: "role", header: "Role", value: (p: Person) => p.role, cell: (p: Person) => <em>{p.role}</em> },
  { id: "seen", header: "Seen", value: (p: Person) => p.seen, sortable: true },
  // No value: drawn, but not sortable, searchable or filterable
  { id: "actions", cell: (p: Person) => <button type="button">Edit {p.name}</button> },
];

type Props = Partial<ComponentProps<typeof DataTable<Person>>>;
const table = (props: Props = {}) => (
  <DataTable data={PEOPLE} columns={COLUMNS} rowId={(p) => p.id} label="People" {...props} />
);

/** The name in each body row, top to bottom. */
const names = () =>
  within(screen.getByRole("table", { name: "People" }))
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0].textContent);

// Behavior: the table is named, has a header per column and a row per item in
// the order given, and draws custom cells as given.
test("draws a header per column and a row per item, in data order with no sort", () => {
  render(table());

  expect(screen.getAllByRole("columnheader").map((th) => th.textContent)).toEqual([
    "Name",
    "Role",
    "Seen",
    "",
  ]);
  expect(names()).toEqual(["Sarah Chen", "Aris Thorne", "Elena Rostova"]);
  expect(screen.getAllByRole("emphasis").map((em) => em.textContent)).toEqual([
    "reviewer",
    "analyst",
    "reviewer",
  ]);
  expect(screen.getByRole("button", { name: "Edit Aris Thorne" })).toBeInTheDocument();
});

// Behavior: only columns marked sortable that have a value get a sort button.
test("only sortable columns with a value can be sorted", () => {
  render(table());

  for (const name of ["Name", "Seen"]) {
    expect(within(screen.getByRole("columnheader", { name })).getByRole("button")).toBeInTheDocument();
  }
  expect(within(screen.getByRole("columnheader", { name: "Role" })).queryByRole("button")).toBeNull();
});

// Behavior: defaultSort sorts on first render and marks that column sorted; an
// empty value sorts last in either direction.
test.each([
  ["Name", { id: "name" }, "ascending", ["Aris Thorne", "Elena Rostova", "Sarah Chen"]],
  ["Name", { id: "name", desc: true }, "descending", ["Sarah Chen", "Elena Rostova", "Aris Thorne"]],
  ["Seen", { id: "seen" }, "ascending", ["Sarah Chen", "Elena Rostova", "Aris Thorne"]],
  ["Seen", { id: "seen", desc: true }, "descending", ["Elena Rostova", "Sarah Chen", "Aris Thorne"]],
])("defaultSort on %s %o sorts %s on first render", (header, defaultSort, direction, order) => {
  render(table({ defaultSort }));

  expect(screen.getByRole("columnheader", { name: header })).toHaveAttribute("aria-sort", direction);
  expect(names()).toEqual(order);
});

test("clicking a sortable header sorts by it, then reverses, then clears", async () => {
  const user = userEvent.setup();
  render(table());
  const name = screen.getByRole("columnheader", { name: "Name" });

  expect(name).toHaveAttribute("aria-sort", "none");

  await user.click(screen.getByRole("button", { name: "Name" }));
  expect(name).toHaveAttribute("aria-sort", "ascending");
  expect(names()).toEqual(["Aris Thorne", "Elena Rostova", "Sarah Chen"]);

  await user.click(screen.getByRole("button", { name: "Name" }));
  expect(name).toHaveAttribute("aria-sort", "descending");
  expect(names()).toEqual(["Sarah Chen", "Elena Rostova", "Aris Thorne"]);

  await user.click(screen.getByRole("button", { name: "Name" }));
  expect(name).toHaveAttribute("aria-sort", "none");
  expect(names()).toEqual(["Sarah Chen", "Aris Thorne", "Elena Rostova"]);
});

test("sorting a column with an empty value keeps that row last", async () => {
  const user = userEvent.setup();
  render(table());

  await user.click(screen.getByRole("button", { name: "Seen" }));
  expect(names()).toEqual(["Sarah Chen", "Elena Rostova", "Aris Thorne"]);
});

// Behavior: search ignores case and surrounding spaces and matches any column
// with a value, custom cells included; columns without a value aren't searched.
test.each([
  ["  ROSTOVA ", ["Elena Rostova"]],
  ["analyst", ["Aris Thorne"]],
])("search %j shows %j", (search, shown) => {
  render(table({ search }));
  expect(names()).toEqual(shown);
});

test("search doesn't look in columns without a value", () => {
  render(table({ search: "edit" }));
  expect(screen.getByText("No matching rows.")).toBeInTheDocument();
});

// Behavior: column filters match the whole value exactly, an empty filter
// means All, and filters combine with search.
test.each([
  [{ columnFilters: { role: "reviewer" } }, ["Sarah Chen", "Elena Rostova"]],
  [{ columnFilters: { role: "" } }, ["Sarah Chen", "Aris Thorne", "Elena Rostova"]],
  [{ columnFilters: { role: "reviewer" }, search: "sarah" }, ["Sarah Chen"]],
])("filters %o show %j", (props, shown) => {
  render(table(props));
  expect(names()).toEqual(shown);
});

test("a filter that only partly matches shows no rows", () => {
  render(table({ columnFilters: { role: "review" } }));
  expect(screen.getByText("No matching rows.")).toBeInTheDocument();
});

// Behavior: an empty table says so, and a table whose rows are all filtered
// out says something different, so the user knows whether to clear a filter.
// Neither message shows while rows do.
test("tells an empty table apart from one whose rows are all filtered out", () => {
  const messages = { empty: "No people yet.", noMatches: "Nothing matches." };
  const { rerender } = render(table({ data: [], ...messages }));
  expect(screen.getByText("No people yet.")).toBeInTheDocument();
  expect(screen.queryByText("Nothing matches.")).toBeNull();

  rerender(table({ search: "zzz", ...messages }));
  expect(screen.getByText("Nothing matches.")).toBeInTheDocument();
  expect(screen.queryByText("No people yet.")).toBeNull();

  rerender(table(messages));
  expect(screen.queryByText("No people yet.")).toBeNull();
  expect(screen.queryByText("Nothing matches.")).toBeNull();
});

test("uses its own empty and no-match messages when none are given", () => {
  const { rerender } = render(table({ data: [] }));
  expect(screen.getByText("No rows yet.")).toBeInTheDocument();
  rerender(table({ search: "zzz" }));
  expect(screen.getByText("No matching rows.")).toBeInTheDocument();
});

// Behavior: a row with an empty value never matches a filter, so filtering by
// "Seen" leaves out people never seen.
test("a row whose value is empty doesn't match a filter", () => {
  render(table({ columnFilters: { seen: "2026-10-05" } }));
  expect(names()).toEqual(["Elena Rostova"]);
});

// Behavior: maxHeight caps the scrolling area's height, so a long table scrolls
// under its sticky header; without it the table grows to fit its rows.
test("maxHeight caps the scrolling area's height, and only when given", () => {
  const { rerender } = render(table({ maxHeight: "20rem" }));
  const scroller = () => screen.getByRole("table", { name: "People" }).parentElement!;
  expect(scroller()).toHaveStyle({ maxHeight: "20rem" });

  rerender(table());
  expect(scroller().style.maxHeight).toBe("");
});

// Behavior: without rowId, rows are keyed by position, and sorting still keeps
// each row's cells together.
test("without rowId, sorting keeps each row's cells together", async () => {
  const user = userEvent.setup();
  render(<DataTable data={PEOPLE} columns={COLUMNS} label="People" />);

  await user.click(screen.getByRole("button", { name: "Name" }));
  expect(names()).toEqual(["Aris Thorne", "Elena Rostova", "Sarah Chen"]);
  const first = within(screen.getByRole("table", { name: "People" })).getAllByRole("row")[1];
  expect(within(first).getByRole("button", { name: "Edit Aris Thorne" })).toBeInTheDocument();
});

describe("DaisyUI options", () => {
  type Run = { id: string; score: number };
  // Out of order, so the first two rows are not the two largest
  const RUNS: Run[] = [
    { id: "a", score: 3 },
    { id: "b", score: 9 },
    { id: "c", score: 1 },
    { id: "d", score: 7 },
    { id: "e", score: 5 },
  ];
  const RUN_COLUMNS = [
    { id: "run", header: "Run", value: (r: Run) => r.id, sortable: true },
    { id: "score", header: "Score", value: (r: Run) => r.score, sortable: true },
  ];
  type RunProps = Partial<ComponentProps<typeof DataTable<Run>>>;
  const runs = (props: RunProps = {}) => (
    <DataTable data={RUNS} columns={RUN_COLUMNS} rowId={(r) => r.id} label="Runs" {...props} />
  );
  /** The score in each body row, top to bottom. */
  const scores = () =>
    within(screen.getByRole("table", { name: "Runs" }))
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[1].textContent);

  /** The table's outer wrapper, which carries F.1's frame: table > scroller > wrapper. */
  const wrapper = () => screen.getByRole("table", { name: "People" }).parentElement!.parentElement!;
  const frameClasses = dataTableClasses().frame.split(" ");

  test("by default draws DaisyUI's table table-md, pins the header, adds no stripes and frames the table", () => {
    render(table());
    const el = screen.getByRole("table", { name: "People" });

    expect(el).toHaveClass("table", "table-md", "table-pin-rows");
    expect(el).not.toHaveClass("table-zebra");
    expect(wrapper()).toHaveClass("overflow-hidden", ...frameClasses);
  });

  test("size, zebra, pinRows and framed pick the DaisyUI classes and drop the frame", () => {
    render(table({ size: "xs", zebra: true, pinRows: false, framed: false }));
    const el = screen.getByRole("table", { name: "People" });

    expect(el).toHaveClass("table", "table-xs", "table-zebra");
    expect(el).not.toHaveClass("table-md");
    expect(el).not.toHaveClass("table-pin-rows");
    for (const cls of [...frameClasses, "overflow-hidden"]) {
      expect(wrapper()).not.toHaveClass(cls);
    }
  });

  test("maxRows draws at most that many rows, chosen after sorting every row", async () => {
    const user = userEvent.setup();
    render(runs({ maxRows: 2 }));
    expect(scores()).toEqual(["3", "9"]);

    await user.click(screen.getByRole("button", { name: "Score" }));
    await user.click(screen.getByRole("button", { name: "Score" }));
    expect(screen.getByRole("columnheader", { name: "Score" })).toHaveAttribute("aria-sort", "descending");
    expect(scores()).toEqual(["9", "7"]);
  });

  test("a numeric column sorts ascending on its first click", async () => {
    const user = userEvent.setup();
    render(runs());

    await user.click(screen.getByRole("button", { name: "Score" }));
    expect(screen.getByRole("columnheader", { name: "Score" })).toHaveAttribute("aria-sort", "ascending");
    expect(scores()).toEqual(["1", "3", "5", "7", "9"]);
  });

  test("uppercaseHeaders={false} keeps header labels in their own case", () => {
    const { rerender } = render(table());
    const header = () => screen.getByRole("columnheader", { name: "Name" });
    expect(within(header()).getByRole("button")).toHaveClass("uppercase");

    rerender(table({ uppercaseHeaders: false }));
    expect(header()).not.toHaveClass("uppercase");
    expect(within(header()).getByRole("button")).not.toHaveClass("uppercase");
  });

  // The admin screens build their columns inline on every render. A cell that
  // was mounted as a component would get a new type each time and be remounted,
  // so the button the user just pressed would lose focus.
  test("a row button keeps its element and focus when the parent re-renders with new columns", async () => {
    const user = userEvent.setup();
    function Screen() {
      const [clicks, setClicks] = useState(0);
      const columns = [
        { id: "run", header: "Run", value: (r: Run) => r.id },
        {
          id: "open",
          cell: (r: Run) => (
            <button type="button" onClick={() => setClicks((n) => n + 1)}>
              Open {r.id}
            </button>
          ),
        },
      ];
      return (
        <>
          <p>Clicks: {clicks}</p>
          <DataTable data={RUNS} columns={columns} rowId={(r) => r.id} label="Runs" />
        </>
      );
    }
    render(<Screen />);
    const button = screen.getByRole("button", { name: "Open b" });

    await user.click(button);
    expect(screen.getByText("Clicks: 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open b" })).toBe(button);
    expect(document.activeElement).toBe(button);
  });

  test("an unsorted sortable header says aria-sort none and titles its button; a fixed header has neither", () => {
    render(table());
    const name = screen.getByRole("columnheader", { name: "Name" });
    const role = screen.getByRole("columnheader", { name: "Role" });

    expect(name).toHaveAttribute("aria-sort", "none");
    expect(within(name).getByRole("button", { name: "Name" })).toHaveAttribute("title", "Sort by Name");
    expect(role).not.toHaveAttribute("aria-sort");
    expect(within(role).queryByRole("button")).toBeNull();
  });

  test.each([
    ["sm", "table table-sm"],
    ["md", "table table-md"],
  ] as const)("dataTableClasses(%j).table is %j", (size, expected) => {
    expect(dataTableClasses(size).table).toBe(expected);
  });
});
