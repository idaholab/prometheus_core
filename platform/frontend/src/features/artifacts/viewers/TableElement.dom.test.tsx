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

/* The table viewer as a user meets it: an inline CSV drawn through DataTable as a
 * small striped table under a pinned header that keeps the file's header case,
 * every column sorted by its cells (numbers by value before text, text in
 * natural order, empty cells last), a blank header, the 1,000-row cap, a
 * header-only file, and the Raw toggle. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { TableElement } from "./TableElement.tsx";

const renderTable = (source: string) =>
  render(<TableElement element={{ type: "file", name: "temps.csv", props: { source } }} />);

const theTable = () => screen.getByRole("table", { name: "temps.csv" });

/** The body rows, without the header row. */
const bodyRows = () => within(theTable()).getAllByRole("row").slice(1);

/** The text of one column's cells, top to bottom. */
const columnText = (index: number) =>
  bodyRows().map((row) => within(row).getAllByRole("cell")[index].textContent);

const READINGS = ["temp_K,run,dT", "601.8,10,0.5", "588.0,9,0.25", "593.2,11,0.125"].join("\n");

test("draws the CSV as an extra-small striped table with a pinned header", () => {
  renderTable(READINGS);

  const table = theTable();
  expect(table).toHaveClass("table", "table-xs", "table-zebra", "table-pin-rows");
  expect(columnText(0)).toEqual(["601.8", "588.0", "593.2"]);
});

test("keeps the CSV's header case instead of uppercasing it", () => {
  renderTable(READINGS);

  const header = screen.getByRole("columnheader", { name: "temp_K" });
  const sortButton = within(header).getByRole("button", { name: "temp_K" });
  expect(sortButton.textContent).toBe("temp_K");
  expect(sortButton).not.toHaveClass("uppercase");
  expect(header).not.toHaveClass("uppercase");
});

test("one click on a numeric header sorts it by value, ascending", async () => {
  const user = userEvent.setup();
  renderTable(READINGS);

  await user.click(screen.getByRole("button", { name: "temp_K" }));
  expect(columnText(0)).toEqual(["588.0", "593.2", "601.8"]);
  expect(screen.getByRole("columnheader", { name: "temp_K" })).toHaveAttribute("aria-sort", "ascending");

  await user.click(screen.getByRole("button", { name: "run" }));
  expect(columnText(1)).toEqual(["9", "10", "11"]);

  // A string or code-unit sort would put 0.5 first; the value sort puts 0.125 first.
  await user.click(screen.getByRole("button", { name: "dT" }));
  expect(columnText(2)).toEqual(["0.125", "0.25", "0.5"]);
});

test("a text column sorts in natural, accent-aware order", async () => {
  const user = userEvent.setup();
  renderTable(["sample", "item10", "Zeta", "item2", "Émile"].join("\n"));

  await user.click(screen.getByRole("button", { name: "sample" }));
  expect(columnText(0)).toEqual(["Émile", "item2", "item10", "Zeta"]);
});

test("a number column sorts by value, with a text placeholder after the numbers", async () => {
  const user = userEvent.setup();
  renderTable(["reading", "-3", "N/A", "0.5", "0.25", "1e3", "9.75", "10"].join("\n"));

  await user.click(screen.getByRole("button", { name: "reading" }));
  expect(columnText(0)).toEqual(["-3", "0.25", "0.5", "9.75", "10", "1e3", "N/A"]);
});

test("past the first 10 rows, a placeholder sorts after the numbers and an empty cell sorts last both ways", async () => {
  const user = userEvent.setup();
  // Ten numbers first, so a sort picked from the first rows sees only numbers
  const numbers = ["7", "2", "10", "5", "1", "9", "3", "8", "6", "4"];
  const rows = [...numbers.map((n) => `r${n},${n}`), "r11,N/A", "r12,"];
  renderTable(["id,level", ...rows].join("\n"));

  await user.click(screen.getByRole("button", { name: "level" }));
  expect(columnText(1)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "N/A", ""]);
  expect(screen.getByRole("columnheader", { name: "level" })).toHaveAttribute("aria-sort", "ascending");

  await user.click(screen.getByRole("button", { name: "level" }));
  expect(columnText(1)).toEqual(["N/A", "10", "9", "8", "7", "6", "5", "4", "3", "2", "1", ""]);
  expect(screen.getByRole("columnheader", { name: "level" })).toHaveAttribute("aria-sort", "descending");
});

test("a blank header reads (blank) and still sorts its column", async () => {
  const user = userEvent.setup();
  renderTable([",name", "10,a", "2,b", "9,c"].join("\n"));

  const header = screen.getByRole("columnheader", { name: "(blank)" });
  await user.click(within(header).getByRole("button", { name: "(blank)" }));
  expect(columnText(0)).toEqual(["2", "9", "10"]);
});

test("a 1,500-row CSV draws 1,000 rows and says so in the footer", () => {
  const rows = Array.from({ length: 1500 }, (_, i) => String(i + 1));
  renderTable(["temp_K", ...rows].join("\n"));

  expect(bodyRows()).toHaveLength(1000);
  expect(screen.getByText(/Showing 1,000 of 1,500 rows/)).toBeInTheDocument();
});

test("a header-only CSV shows No rows", () => {
  renderTable("temp_K,run\n");

  expect(bodyRows()).toHaveLength(0);
  expect(screen.getByText("No rows")).toBeInTheDocument();
});

test("an empty file shows Empty file, with no table and no view toggle", () => {
  renderTable("");

  expect(screen.getByText("Empty file")).toBeInTheDocument();
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByRole("button", { name: "Raw" })).toBeNull();
});

test("a header cycles ascending, descending, then back to the source order", async () => {
  const user = userEvent.setup();
  renderTable(READINGS);
  const header = () => screen.getByRole("columnheader", { name: "temp_K" });
  const sortButton = screen.getByRole("button", { name: "temp_K" });
  expect(header()).toHaveAttribute("aria-sort", "none");

  await user.click(sortButton);
  expect(columnText(0)).toEqual(["588.0", "593.2", "601.8"]);
  expect(header()).toHaveAttribute("aria-sort", "ascending");

  await user.click(sortButton);
  expect(columnText(0)).toEqual(["601.8", "593.2", "588.0"]);
  expect(header()).toHaveAttribute("aria-sort", "descending");

  await user.click(sortButton);
  expect(columnText(0)).toEqual(["601.8", "588.0", "593.2"]);
  expect(header()).toHaveAttribute("aria-sort", "none");
});

test("the Raw toggle shows the CSV text in place of the table", async () => {
  const user = userEvent.setup();
  renderTable(READINGS);

  await user.click(screen.getByRole("button", { name: "Raw" }));

  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getByText(READINGS, { normalizer: (text) => text })).toBeInTheDocument();
});
