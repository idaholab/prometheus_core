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

/* The family tree's behavior: picking nodes, their records, closing a record,
 * and the zoom buttons. jsdom has no layout, so React Flow leaves the nodes
 * hidden until it would have measured them; they're reached with
 * `hidden: true`. ProvenanceGraph.browser.test.tsx checks the real layout,
 * colors and where a record opens. */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { LibraryArtifact } from "@/features/artifacts/library/types";
import { familyTree, type FamilyTree } from "./familyTree";
import { ProvenanceGraph } from "./ProvenanceGraph";

const NOW = Date.parse("2026-11-30T10:40:00Z");

function artifact(
  id: string,
  job?: string,
  inputs: string[] = [],
  review?: LibraryArtifact["review"],
): LibraryArtifact {
  return {
    artifact_id: id,
    name: `${id}.json`,
    mime_type: "application/json",
    description: `${id} file`,
    tags: [],
    render_hint: "json",
    content_url: `/files/${id}`,
    size_bytes: 1024,
    origin: job ? { kind: "job", jobId: job, agent: `${job} Agent` } : { kind: "upload", by: "M. Ortiz" },
    started_by: "Dr. A. Vance",
    created_at: "2026-11-30T08:40:00Z",
    details: { format: "JSON", checksum: "sha256 0", scope: "Project", stored_in: "DeepLynx" },
    lineage: {
      made_from: inputs.map((input) => ({ artifact_id: input, name: `${input}.json` })),
      used_by: [],
      produced: [],
    },
    review:
      review ??
      (job
        ? { status: "approved", checkpoint: `CKP-${id}`, by: "M. Ortiz", at: "2026-11-30T09:14:00Z" }
        : { status: "uploaded" }),
  };
}

const LIBRARY = [
  artifact("REQ"),
  artifact("PLANT", "JOB-1", ["REQ"]),
  artifact("OUT", "JOB-2", ["PLANT"], {
    status: "pending",
    checkpoint: "CKP-OUT",
    assigned_to: "Reviewers",
    raised_at: "2026-11-30T10:00:00Z",
  }),
];

/** Each ResizeObserver callback and what it watches, so a test can play a resize of the graph's box. */
let resizes: { callback: () => void; target?: Element }[] = [];

beforeEach(() => {
  resizes = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private entry: { callback: () => void; target?: Element };
      constructor(callback: () => void) {
        this.entry = { callback };
        resizes.push(this.entry);
      }
      observe(target: Element) {
        this.entry.target = target;
      }
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function draw(options: { tree?: FamilyTree; knownIds?: string[]; onOpen?: (id: string) => void } = {}) {
  const {
    tree = familyTree(LIBRARY, "PLANT"),
    knownIds = ["REQ", "PLANT", "OUT"],
    onOpen = () => {},
  } = options;
  render(
    <MemoryRouter>
      <button type="button">Elsewhere</button>
      <ProvenanceGraph
        tree={tree}
        now={NOW}
        knownIds={new Set(knownIds)}
        onOpen={onOpen}
        jobsPath="/jobs-console"
        approvalQueuePath="/approval-queue"
      />
    </MemoryRouter>,
  );
  return screen.getByRole("group", { name: "Family tree" });
}

/** A node's button by its label. Hidden elements have no accessible name in jsdom, so this reads the attribute. */
function node(name: RegExp): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>("button[aria-label]")].filter((button) =>
    name.test(button.getAttribute("aria-label")!),
  );
  expect(found).toHaveLength(1);
  return found[0];
}
const record = () => screen.queryByRole("dialog", { hidden: true });

/** Places the box and every node, as a browser would, so the record can sit beside its node. */
function placeNodes(nodeLeft: number) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute("role") === "group")
      return DOMRect.fromRect({ x: 0, y: 0, width: 900, height: 700 });
    return DOMRect.fromRect({ x: nodeLeft, y: 120, width: 232, height: 74 });
  });
}

// Behavior: every node is a button named by what it is, its title and its
// detail line, under the Ancestors and Descendants headings.
test("every node is a named button, under the section headings", () => {
  draw();

  expect(node(/^This artifact: PLANT\.json, PLANT file · 1 KB$/)).toHaveAttribute("aria-expanded", "false");
  expect(node(/^Input · uploaded: REQ\.json, REQ file · M\. Ortiz$/)).toBeInTheDocument();
  expect(node(/^Agent run: JOB-1 Agent, JOB-1 · /)).toBeInTheDocument();
  expect(node(/^Artifact · pending review: OUT\.json/)).toBeInTheDocument();
  expect(node(/^Decision · approved: M\. Ortiz · Approver/)).toBeInTheDocument();
  expect(node(/^Decision · pending: Reviewers, CKP-OUT · waiting 40m$/)).toBeInTheDocument();
  expect(screen.getByText("Ancestors")).toBeInTheDocument();
  expect(screen.getByText("Descendants")).toBeInTheDocument();
});

// Behavior: picking a run opens its record beside it, with the Jobs Console
// link; picking it again closes it; picking another node switches to it.
test("a node's record opens, closes on a second pick, and switches to another node", () => {
  placeNodes(500);
  draw();

  fireEvent.click(node(/^Agent run: JOB-1/));
  const run = screen.getByRole("dialog", { name: "JOB-1 Agent", hidden: true });
  expect(run).toHaveTextContent("Agent run · JOB-1");
  expect(run).toHaveTextContent("started byDr. A. Vance");
  expect(within(run).getByRole("link", { name: "Open in Jobs Console", hidden: true })).toHaveAttribute(
    "href",
    "/jobs-console",
  );
  expect(node(/^Agent run: JOB-1/)).toHaveAttribute("aria-expanded", "true");
  // To the node's left, which has room: 500 - 232 - 16.
  expect(run).toHaveStyle({ left: "252px", top: "120px" });

  fireEvent.click(node(/^Agent run: JOB-1/));
  expect(record()).toBeNull();

  fireEvent.click(node(/^Agent run: JOB-1/));
  fireEvent.click(node(/^Decision · pending/));
  expect(
    within(record()!).getByRole("link", { name: "Open in Approval Queue", hidden: true }),
  ).toHaveAttribute("href", "/approval-queue");
});

// Behavior: with no room on its left, a record opens to the node's right.
test("a record opens to the right of a node with no room on its left", () => {
  placeNodes(100);
  draw();

  fireEvent.click(node(/^Agent run: JOB-1/));

  // 100 + 232 + 16.
  expect(record()).toHaveStyle({ left: "348px" });
});

// Behavior: another artifact's record has Open, which opens it; the selected
// artifact's and one outside the library's have none.
test("Open opens another artifact, and is missing where it can't", () => {
  const onOpen = vi.fn();
  draw({ onOpen, knownIds: ["PLANT", "OUT"] });

  fireEvent.click(node(/^Artifact · pending review/));
  fireEvent.click(within(record()!).getByRole("button", { name: "Open", hidden: true }));
  expect(onOpen).toHaveBeenCalledWith("OUT");

  fireEvent.click(node(/^Input · uploaded: REQ/));
  expect(within(record()!).queryByRole("button", { name: "Open", hidden: true })).toBeNull();
  expect(within(record()!).queryByRole("link", { hidden: true })).toBeNull();

  fireEvent.click(node(/^This artifact/));
  expect(within(record()!).queryByRole("button", { name: "Open", hidden: true })).toBeNull();
});

// Behavior: Escape closes the record and puts focus back on its node; Escape
// with nothing open, and a click inside the record, leave things as they are;
// a click anywhere else closes it.
test("Escape closes the record back to its node, and a click outside closes it", () => {
  const box = draw();

  fireEvent.keyDown(box, { key: "Escape" });
  fireEvent.click(node(/^Agent run: JOB-1/));
  fireEvent.keyDown(box, { key: "Enter" });
  expect(record()).not.toBeNull();
  fireEvent.keyDown(box, { key: "Escape" });
  expect(record()).toBeNull();
  expect(node(/^Agent run: JOB-1/)).toHaveFocus();

  fireEvent.click(node(/^Agent run: JOB-1/));
  fireEvent.pointerDown(within(record()!).getByText("JOB-1 Agent"));
  fireEvent.pointerDown(node(/^Decision · pending/));
  expect(record()).not.toBeNull();
  fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
  expect(record()).toBeNull();
});

// Behavior: the zoom buttons and a resize work the graph without errors, and
// a tree with one side only has only that side's heading.
test("the zoom buttons and a resize run, and a one-sided tree has one heading", async () => {
  draw({ tree: familyTree(LIBRARY, "PLANT", "ancestors") });

  for (const name of ["Zoom in", "Zoom out", "Fit to view"]) {
    fireEvent.click(screen.getByRole("button", { name }));
  }
  // Only the graph's own observer: React Flow's need a real layout.
  const box = screen.getByRole("group", { name: "Family tree" });
  // It starts watching once React Flow is ready, a tick after the first render.
  await waitFor(() => expect(resizes.some(({ target }) => target === box)).toBe(true));
  for (const { callback, target } of resizes) if (target === box) callback();

  expect(screen.getByText("Ancestors")).toBeInTheDocument();
  expect(screen.queryByText("Descendants")).toBeNull();
});
