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

/* The G.1 artifacts table in a real browser, with the app's CSS: long file and
 * agent names wrap inside their cells instead of being cut off, so the table
 * fits the panel's width. StoragePanel.dom.test.tsx covers the chips. */
import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { ALL } from "@/lib/listFilter";
import { StoragePanel, type ArtifactRow } from "./StoragePanel.tsx";

const LONG_NAME = "reactor_core_thermal_hydraulics_reports_v12.pdf";
const LONG_AGENT = "Thermal-Hydraulic Transient Analysis Modeler";

const ROWS: ArtifactRow[] = [
  {
    id: `RUN-3942-${LONG_NAME}`,
    name: LONG_NAME,
    agent: LONG_AGENT,
    runId: "RUN-3942",
    size: "12.4 MB",
    created: "2h ago",
  },
  {
    id: "RUN-3941-core_mesh_v3.exo",
    name: "core_mesh_v3.exo",
    agent: "Mesh Generator",
    runId: "RUN-3941",
    size: "1.8 GB",
    created: "3h ago",
  },
];

/** How many lines an element's text takes up. */
function lines(element: Element): number {
  const range = document.createRange();
  range.selectNodeContents(element);
  return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
}

/** The element and everything inside it. */
const selfAndDescendants = (element: Element) => [element, ...element.querySelectorAll("*")];

// Behavior: at the panel's width, the full file and agent names show, wrapped
// over more than one line rather than cut off with an ellipsis; a size stays
// on one line with its unit; the table doesn't scroll sideways, and every
// header label fits its column.
test("long file and agent names wrap, Run ID and Size stay on one line, and the table fits 560px", async () => {
  expect(LONG_NAME).toHaveLength(47);
  // Measured in the app's fonts, not a fallback: request both faces (Run ID is
  // font-mono), and fail if the browser has no such face to load
  for (const font of ['13px "Geist Variable"', '13px "Geist Mono Variable"']) {
    expect(await document.fonts.load(font), font).not.toHaveLength(0);
  }
  render(
    <div style={{ width: 560 }}>
      <StoragePanel
        usedLabel="1.2 GB"
        totalLabel="10 GB"
        percent={12}
        artifacts={ROWS}
        selectedType={ALL}
        onSelectType={() => {}}
        noMatches={false}
      />
    </div>,
  );
  await document.fonts.ready;
  const table = screen.getByRole("table", { name: "Generated artifacts" });
  const scroller = table.parentElement!;

  for (const text of [LONG_NAME, LONG_AGENT]) {
    const label = within(table).getByText(text);
    const cell = label.closest("td")!;
    // Nothing in the cell cuts the text off with an ellipsis or clips it
    for (const element of selfAndDescendants(cell)) {
      expect(getComputedStyle(element).textOverflow, text).not.toBe("ellipsis");
    }
    expect(label.scrollWidth, text).toBeLessThanOrEqual(label.clientWidth);
    // and the text wraps, so the cell is taller than one line
    expect(lines(label), text).toBeGreaterThan(1);
  }
  // A size never splits from its unit
  expect(lines(within(table).getByRole("cell", { name: "12.4 MB" }))).toBe(1);
  // and a run ID never breaks after its dash (measured inside its button, whose
  // own box would otherwise count as a second line)
  expect(lines(within(table).getByRole("button", { name: "RUN-3942" }))).toBe(1);

  const widths = [...table.querySelectorAll("th")].map((th) => `${th.textContent}: ${th.offsetWidth}`);
  expect(scroller.scrollWidth, `columns ${widths.join(", ")}`).toBeLessThanOrEqual(scroller.clientWidth);
  for (const header of within(table).getAllByRole("columnheader")) {
    expect(header.scrollWidth, header.textContent ?? "").toBeLessThanOrEqual(header.clientWidth);
  }
});
