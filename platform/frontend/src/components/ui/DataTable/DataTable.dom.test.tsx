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
import type { ComponentProps } from "react";
import { expect, test } from "vitest";
import { DataTable } from "./DataTable.tsx";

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

  expect(name).not.toHaveAttribute("aria-sort");

  await user.click(screen.getByRole("button", { name: "Name" }));
  expect(name).toHaveAttribute("aria-sort", "ascending");
  expect(names()).toEqual(["Aris Thorne", "Elena Rostova", "Sarah Chen"]);

  await user.click(screen.getByRole("button", { name: "Name" }));
  expect(name).toHaveAttribute("aria-sort", "descending");
  expect(names()).toEqual(["Sarah Chen", "Elena Rostova", "Aris Thorne"]);

  await user.click(screen.getByRole("button", { name: "Name" }));
  expect(name).not.toHaveAttribute("aria-sort");
  expect(names()).toEqual(["Sarah Chen", "Aris Thorne", "Elena Rostova"]);
});

// Behavior: the sorted column's arrow is full strength and the unsorted
// columns' arrows stay subtle, so the active sort stands out.
test("the sorted column's arrow stands out from the unsorted ones", async () => {
  const user = userEvent.setup();
  render(table());
  const icon = (header: string) =>
    within(screen.getByRole("columnheader", { name: header })).getByTestId("sort-icon");

  expect(icon("Name")).not.toHaveClass("text-base-content");
  await user.click(screen.getByRole("button", { name: "Name" }));
  expect(icon("Name")).toHaveClass("text-base-content");
  expect(icon("Seen")).not.toHaveClass("text-base-content");
  await user.click(screen.getByRole("button", { name: "Name" }));
  expect(icon("Name")).toHaveClass("text-base-content");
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
