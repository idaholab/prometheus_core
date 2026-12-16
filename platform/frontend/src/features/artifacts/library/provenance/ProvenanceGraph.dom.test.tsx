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
 * and the zoom buttons. React Flow shows a node once it has measured it, so
 * measureReactFlow gives every node a size. ProvenanceGraph.browser.test.tsx
 * checks the real layout, colors and where a record opens. */
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { LibraryArtifact } from "@/features/artifacts/library/types";
import { measureReactFlow } from "@/test/reactFlowLayout";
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

let flow: ReturnType<typeof measureReactFlow>;
beforeEach(() => {
  flow = measureReactFlow();
});
afterEach(() => {
  // Unmount first, so nothing makes a ResizeObserver after the stand-in is gone.
  cleanup();
  flow.restore();
  vi.restoreAllMocks();
});

/** Draws the tree and waits for React Flow to show its nodes. */
async function draw(options: { tree?: FamilyTree; knownIds?: string[]; onOpen?: (id: string) => void } = {}) {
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
  // Every node is a button with aria-expanded; they show once all are measured.
  await waitFor(() =>
    expect(screen.queryAllByRole("button", { expanded: false })).toHaveLength(tree.nodes.length),
  );
  return screen.getByRole("group", { name: "Family tree" });
}

/** A node's button. Each pick redraws the nodes, which React Flow then measures again, so this waits for it. */
const node = (name: RegExp) => screen.findByRole("button", { name });
const record = () => screen.queryByRole("dialog");

/**
 * Places the box (900 by 700) and every node, as a browser would, so the
 * record can sit beside its node. The record measures as a node does, 74 high.
 */
function placeNodes(nodeLeft: number, nodeTop = 120) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute("role") === "group")
      return DOMRect.fromRect({ x: 0, y: 0, width: 900, height: 700 });
    return DOMRect.fromRect({ x: nodeLeft, y: nodeTop, width: 232, height: 74 });
  });
}

// Behavior: every node is a button named by what it is, its title and its
// detail line, under the Ancestors and Descendants headings.
test("every node is a named button, under the section headings", async () => {
  await draw();

  expect(await node(/^This artifact: PLANT\.json, PLANT file · 1 KB$/)).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  expect(await node(/^Input · uploaded: REQ\.json, REQ file · M\. Ortiz$/)).toBeInTheDocument();
  expect(await node(/^Agent run: JOB-1 Agent, JOB-1 · /)).toBeInTheDocument();
  expect(await node(/^Artifact · pending review: OUT\.json/)).toBeInTheDocument();
  expect(await node(/^Decision · approved: M\. Ortiz · Approver/)).toBeInTheDocument();
  expect(await node(/^Decision · pending: Reviewers, CKP-OUT · waiting 40m$/)).toBeInTheDocument();
  expect(screen.getByText("Ancestors")).toBeInTheDocument();
  expect(screen.getByText("Descendants")).toBeInTheDocument();
});

// Behavior: picking a run opens its record beside it, with the Jobs Console
// link; picking it again closes it; picking another node switches to it.
test("a node's record opens, closes on a second pick, and switches to another node", async () => {
  const user = userEvent.setup();
  placeNodes(500);
  await draw();

  await user.click(await node(/^Agent run: JOB-1/));
  const run = screen.getByRole("dialog", { name: "JOB-1 Agent" });
  expect(run).toHaveTextContent("Agent run · JOB-1");
  expect(run).toHaveTextContent("started byDr. A. Vance");
  expect(within(run).getByRole("link", { name: "Open in Jobs Console" })).toHaveAttribute(
    "href",
    "/jobs-console",
  );
  expect(await node(/^Agent run: JOB-1/)).toHaveAttribute("aria-expanded", "true");
  // To the node's left, which has room: 500 - 232 - 16.
  expect(run).toHaveStyle({ left: "252px", top: "120px" });

  await user.click(await node(/^Agent run: JOB-1/));
  expect(record()).toBeNull();

  await user.click(await node(/^Agent run: JOB-1/));
  await user.click(await node(/^Decision · pending/));
  expect(within(record()!).getByRole("link", { name: "Open in Approval Queue" })).toHaveAttribute(
    "href",
    "/approval-queue",
  );
});

// Behavior: with no room on its left, a record opens to the node's right.
test("a record opens to the right of a node with no room on its left", async () => {
  const user = userEvent.setup();
  placeNodes(100);
  await draw();

  await user.click(await node(/^Agent run: JOB-1/));

  // 100 + 232 + 16.
  expect(record()).toHaveStyle({ left: "348px" });
});

// Behavior: by a node near the bottom of the box, the record moves up to fit inside it.
test("a record by a node near the bottom moves up to fit inside the box", async () => {
  const user = userEvent.setup();
  placeNodes(500, 660);
  await draw();

  await user.click(await node(/^Agent run: JOB-1/));

  // 700 - 74 - 8.
  expect(record()).toHaveStyle({ top: "618px" });
});

// Behavior: another artifact's record has Open, which opens it; the selected
// artifact's and one outside the library's have none.
test("Open opens another artifact, and is missing where it can't", async () => {
  const user = userEvent.setup();
  const onOpen = vi.fn();
  await draw({ onOpen, knownIds: ["PLANT", "OUT"] });

  await user.click(await node(/^Artifact · pending review/));
  await user.click(within(record()!).getByRole("button", { name: "Open" }));
  expect(onOpen).toHaveBeenCalledWith("OUT");

  await user.click(await node(/^Input · uploaded: REQ/));
  expect(within(record()!).queryByRole("button", { name: "Open" })).toBeNull();
  expect(within(record()!).queryByRole("link")).toBeNull();

  await user.click(await node(/^This artifact/));
  expect(within(record()!).queryByRole("button", { name: "Open" })).toBeNull();
});

// Behavior: a record takes focus as it opens, so from the keyboard its action
// is the next tab stop, and the open node names it in aria-controls.
test("an opened record takes focus, and its node controls it", async () => {
  const user = userEvent.setup();
  await draw();

  // Open and close by pointer, so focus is on the node, then open with Enter.
  await user.click(await node(/^Agent run: JOB-1/));
  await user.click(await node(/^Agent run: JOB-1/));
  expect(await node(/^Agent run: JOB-1/)).not.toHaveAttribute("aria-controls");
  await user.keyboard("{Enter}");

  const run = screen.getByRole("dialog", { name: "JOB-1 Agent" });
  expect(run).toHaveFocus();
  expect(await node(/^Agent run: JOB-1/)).toHaveAttribute("aria-controls", run.id);
  await user.tab();
  expect(within(run).getByRole("link", { name: "Open in Jobs Console" })).toHaveFocus();
});

// Behavior: Escape closes the record and puts focus back on its node; Escape
// with nothing open, another key, and a click inside the record leave things
// as they are; a press on another node switches to it, and a click anywhere
// else closes it.
test("Escape closes the record back to its node, and a click outside closes it", async () => {
  const user = userEvent.setup();
  await draw();

  // Open and close, so focus is on a node with nothing open.
  await user.click(await node(/^Agent run: JOB-1/));
  await user.click(await node(/^Agent run: JOB-1/));
  await user.keyboard("{Escape}");
  expect(record()).toBeNull();

  await user.click(await node(/^Agent run: JOB-1/));
  await user.keyboard("a");
  expect(record()).not.toBeNull();
  await user.keyboard("{Escape}");
  expect(record()).toBeNull();
  expect(await node(/^Agent run: JOB-1/)).toHaveFocus();

  await user.click(await node(/^Agent run: JOB-1/));
  await user.pointer({ keys: "[MouseLeft]", target: within(record()!).getByText("JOB-1 Agent") });
  expect(screen.getByRole("dialog", { name: "JOB-1 Agent" })).toBeInTheDocument();
  await user.click(await node(/^Decision · pending/));
  expect(screen.getByRole("dialog", { name: "Reviewers" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Elsewhere" }));
  expect(record()).toBeNull();
});

// Behavior: a box that changes size refits the tree, which closes an open
// record, and a report of the same size (the first one after load) doesn't.
test("a new box size refits and closes an open record, and the same size doesn't", async () => {
  const user = userEvent.setup();
  const box = await draw();

  await user.click(await node(/^Agent run: JOB-1/));
  act(() => flow.resize(box));
  expect(record()).not.toBeNull();

  act(() => flow.resize(box, DOMRect.fromRect({ width: 640, height: 480 })));
  await waitFor(() => expect(record()).toBeNull());
});

// Behavior: the zoom buttons and a resize work the graph without errors, and
// a tree with one side only has only that side's heading.
test("the zoom buttons and a resize run, and a one-sided tree has one heading", async () => {
  const user = userEvent.setup();
  const box = await draw({ tree: familyTree(LIBRARY, "PLANT", "ancestors") });

  for (const name of ["Zoom in", "Zoom out", "Fit to view"]) {
    await user.click(screen.getByRole("button", { name }));
  }
  flow.resize(box);

  expect(screen.getByText("Ancestors")).toBeInTheDocument();
  expect(screen.queryByText("Descendants")).toBeNull();
});
