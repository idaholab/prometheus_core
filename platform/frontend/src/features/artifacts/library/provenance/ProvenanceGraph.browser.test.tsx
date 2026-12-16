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

/* The family tree (Figma K.2) in a real browser with the app's CSS, as React
 * Flow needs real sizes: the nodes and their looks, each node's record, where
 * the record opens and how it closes, and the zoom buttons. */
import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { LibraryArtifact } from "@/features/artifacts/library/types";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { familyTree } from "./familyTree";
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
    origin: job
      ? { kind: "job", jobId: job, agent: `${job} Agent`, step: 1, duration: "2m 10s" }
      : { kind: "upload", by: "M. Ortiz" },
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

/** K.2's shape: two uploads into a run, the selected artifact, a later run and its pending output. */
const LIBRARY = [
  artifact("REQ"),
  artifact("SIZING"),
  artifact("PLANT", "JOB-1", ["REQ", "SIZING"]),
  artifact("OUT", "JOB-2", ["PLANT"], {
    status: "pending",
    checkpoint: "CKP-OUT",
    assigned_to: "Reviewers",
    raised_at: "2026-11-30T10:00:00Z",
  }),
];

function draw(options: { width?: number; knownIds?: string[]; onOpen?: (id: string) => void } = {}) {
  const { width = 900, knownIds = LIBRARY.map((a) => a.artifact_id), onOpen = () => {} } = options;
  render(
    <MemoryRouter>
      <div style={{ width }}>
        <ProvenanceGraph
          tree={familyTree(LIBRARY, "PLANT")}
          now={NOW}
          knownIds={new Set(knownIds)}
          onOpen={onOpen}
          jobsPath="/jobs-console"
          approvalQueuePath="/approval-queue"
        />
      </div>
    </MemoryRouter>,
  );
  return screen.getByRole("group", { name: "Family tree" });
}

const node = (name: RegExp) => screen.getByRole("button", { name });
const dialog = () => screen.queryByRole("dialog");
const viewportScale = (box: HTMLElement) =>
  new DOMMatrix(getComputedStyle(box.querySelector(".react-flow__viewport")!).transform).a;

// Behavior: every node in the tree shows as a button that names it, with the
// Ancestors and Descendants headings, the legend and the hint under it.
test("every node shows as a button, with the section headings, the legend and the hint", async () => {
  draw();

  await waitFor(() => expect(node(/^This artifact: PLANT\.json/)).toBeVisible());
  expect(node(/^Input · uploaded: REQ\.json, REQ file · M\. Ortiz$/)).toBeVisible();
  expect(node(/^Agent run: JOB-1 Agent/)).toBeVisible();
  expect(node(/^Decision · approved: M\. Ortiz · Approver/)).toBeVisible();
  expect(node(/^Artifact · pending review: OUT\.json/)).toBeVisible();
  expect(node(/^Decision · pending: Reviewers, CKP-OUT · waiting 40m$/)).toBeVisible();
  expect(screen.getByText("Ancestors")).toBeVisible();
  expect(screen.getByText("Descendants")).toBeVisible();
  expect(
    within(screen.getByRole("list", { name: "Legend" }))
      .getAllByRole("listitem")
      .map((li) => li.textContent),
  ).toEqual(["Artifact", "Agent run", "Decision", "This artifact"]);
  expect(screen.getByText("Click a node to open its record")).toBeVisible();
});

for (const theme of THEMES) {
  // Behavior: the selected artifact is outlined in the brand color on its
  // tint, a pending output in warning, its decision dashed, and an approval
  // dashed in success (K.2).
  test(`the nodes are drawn in their tones (${theme} theme)`, async () => {
    setTheme(theme);
    draw();
    await waitFor(() => expect(node(/^This artifact/)).toBeVisible());

    const look = (name: RegExp) => getComputedStyle(node(name));
    expect(look(/^This artifact/).borderTopColor).toBe(token("primary-mark"));
    expect(look(/^This artifact/).backgroundColor).toBe(token("tint-primary"));
    expect(look(/^Artifact · pending review/).borderTopColor).toBe(token("warning-mark"));
    expect(look(/^Decision · pending/).borderTopStyle).toBe("dashed");
    expect(look(/^Decision · approved/).borderTopColor).toBe(token("success-mark"));
    expect(look(/^Decision · approved/).borderTopStyle).toBe("dashed");
    expect(look(/^Agent run: JOB-1/).backgroundColor).toBe(token("base-300"));
    expect(look(/^Input · uploaded: REQ/).backgroundColor).toBe(token("base-200"));
  });
}

// Behavior: a job's inputs and outputs are joined by solid lines in the
// strong line color, each running from one node down to the next; a review
// (approved or awaiting) is dashed, as K.2 draws it.
test("the edges join their nodes, solid for a job and dashed for a review", async () => {
  draw();
  await waitFor(() => expect(node(/^This artifact/)).toBeVisible());
  // React Flow names each edge by the nodes it joins; the line is its path.
  const line = (from: string, to: string) =>
    screen.getByRole("img", { name: `Edge from ${from} to ${to}` }).querySelector("path")!;
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(2);

  const input = line("artifact:REQ", "run:JOB-1");
  near(input.getBoundingClientRect().top, node(/^Input · uploaded: REQ/).getBoundingClientRect().bottom);
  near(input.getBoundingClientRect().bottom, node(/^Agent run: JOB-1/).getBoundingClientRect().top);
  for (const solid of [input, line("run:JOB-1", "artifact:PLANT")]) {
    expect(getComputedStyle(solid).stroke).toBe(token("line-strong"));
    expect(getComputedStyle(solid).strokeDasharray).toBe("none");
  }
  for (const review of [
    line("artifact:PLANT", "decision:CKP-PLANT"),
    line("artifact:OUT", "decision:CKP-OUT"),
  ]) {
    expect(getComputedStyle(review).stroke).toBe(token("line-strong"));
    expect(getComputedStyle(review).strokeDasharray).toBe("4px, 3px");
  }
});

// Behavior: a run's record lists what's known about it and links to the Jobs
// Console; picking the same node again closes it.
test("a run opens its record with a Jobs Console link, and picking it again closes it", async () => {
  draw();
  await waitFor(() => expect(node(/^Agent run: JOB-1/)).toBeVisible());

  await userEvent.click(node(/^Agent run: JOB-1/));

  const record = screen.getByRole("dialog", { name: "JOB-1 Agent" });
  expect(record).toHaveTextContent("Agent run · JOB-1 step 1");
  expect(record).toHaveTextContent("started byDr. A. Vance");
  expect(record).toHaveTextContent("duration2m 10s");
  expect(within(record).getByRole("link", { name: "Open in Jobs Console" })).toHaveAttribute(
    "href",
    "/jobs-console",
  );
  expect(node(/^Agent run: JOB-1/)).toHaveAttribute("aria-expanded", "true");

  await userEvent.click(node(/^Agent run: JOB-1/));
  expect(dialog()).toBeNull();
});

// Behavior: a decision's record links to the Approval Queue, and picking
// another node switches the record to it.
test("a decision links to the Approval Queue, and another node switches the record", async () => {
  draw();
  await waitFor(() => expect(node(/^Decision · pending/)).toBeVisible());

  await userEvent.click(node(/^Decision · pending/));
  expect(within(dialog()!).getByRole("link", { name: "Open in Approval Queue" })).toHaveAttribute(
    "href",
    "/approval-queue",
  );

  await userEvent.click(node(/^Agent run: JOB-2/));
  expect(screen.getByRole("dialog", { name: "JOB-2 Agent" })).toBeVisible();
});

// Behavior: another artifact's record has Open, which opens that artifact;
// one that isn't in the library, and the selected one, have no Open.
test("Open opens another artifact, and is missing where it can't", async () => {
  const onOpen = vi.fn();
  draw({ onOpen, knownIds: ["PLANT", "OUT"] });
  await waitFor(() => expect(node(/^Artifact · pending review/)).toBeVisible());

  await userEvent.click(node(/^Artifact · pending review/));
  await userEvent.click(within(dialog()!).getByRole("button", { name: "Open" }));
  expect(onOpen).toHaveBeenCalledWith("OUT");

  await userEvent.click(node(/^Input · uploaded: REQ/));
  expect(within(dialog()!).queryByRole("button", { name: "Open" })).toBeNull();
  expect(dialog()).toHaveTextContent("uploaded byM. Ortiz");

  await userEvent.click(node(/^This artifact/));
  expect(within(dialog()!).queryByRole("button", { name: "Open" })).toBeNull();
});

// Behavior: Escape closes the record and puts focus back on its node, and a
// click outside the tree closes it too.
test("Escape closes the record back to its node, and a click outside closes it", async () => {
  render(
    <MemoryRouter>
      <button type="button">Elsewhere</button>
      <div style={{ width: 900 }}>
        <ProvenanceGraph
          tree={familyTree(LIBRARY, "PLANT")}
          now={NOW}
          knownIds={new Set()}
          onOpen={() => {}}
          jobsPath="/jobs-console"
          approvalQueuePath="/approval-queue"
        />
      </div>
    </MemoryRouter>,
  );
  await waitFor(() => expect(node(/^Agent run: JOB-1/)).toBeVisible());

  await userEvent.click(node(/^Agent run: JOB-1/));
  await userEvent.keyboard("{Escape}");
  expect(dialog()).toBeNull();
  expect(node(/^Agent run: JOB-1/)).toHaveFocus();

  // Escape with nothing open does nothing.
  await userEvent.keyboard("{Escape}");
  await userEvent.click(node(/^Agent run: JOB-1/));
  await userEvent.click(within(dialog()!).getByText("JOB-1 Agent"));
  expect(dialog()).not.toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Elsewhere" }));
  expect(dialog()).toBeNull();
});

// Behavior: the record opens to the left of its node when there's room, as in K.2.
test("the record opens to the node's left when there's room", async () => {
  draw({ width: 1400 });
  await waitFor(() => expect(node(/^Agent run: JOB-1/)).toBeVisible());

  await userEvent.click(node(/^Agent run: JOB-1/));

  const run = node(/^Agent run: JOB-1/).getBoundingClientRect();
  expect(dialog()!.getBoundingClientRect().right).toBeLessThanOrEqual(run.left);
});

// Behavior: with no room on a node's left, its record opens to its right, inside the box.
test("the record opens to the node's right when there's no room on its left", async () => {
  const box = draw({ width: 640 });
  await waitFor(() => expect(node(/^Input · uploaded: REQ/)).toBeVisible());

  await userEvent.click(node(/^Input · uploaded: REQ/));

  const input = node(/^Input · uploaded: REQ/).getBoundingClientRect();
  const record = dialog()!.getBoundingClientRect();
  expect(record.left).toBeGreaterThanOrEqual(input.right);
  expect(record.right).toBeLessThanOrEqual(box.getBoundingClientRect().right);
});

// Behavior: a record by a node near the bottom of the box moves up to fit
// inside it, so its rows and action aren't cut off.
test("a record by a node near the bottom stays inside the box", async () => {
  const box = draw();
  await waitFor(() => expect(node(/^Artifact · pending review/)).toBeVisible());

  await userEvent.click(node(/^Artifact · pending review/));

  const record = dialog()!.getBoundingClientRect();
  expect(record.bottom).toBeLessThanOrEqual(box.getBoundingClientRect().bottom);
  expect(within(dialog()!).getByRole("button", { name: "Open" })).toBeVisible();
});

// Behavior: zoom in and out change the scale, fit brings the tree back, and
// any zoom closes an open record, which would no longer sit by its node.
test("zoom in, zoom out and fit change the scale, and zooming closes the record", async () => {
  const box = draw();
  await waitFor(() => expect(node(/^This artifact/)).toBeVisible());
  const fitted = viewportScale(box);

  await userEvent.click(node(/^Agent run: JOB-1/));
  await userEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  await waitFor(() => expect(viewportScale(box)).toBeGreaterThan(fitted));
  expect(dialog()).toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "Zoom out" }));
  await userEvent.click(screen.getByRole("button", { name: "Zoom out" }));
  await waitFor(() => expect(viewportScale(box)).toBeLessThan(fitted));

  await userEvent.click(screen.getByRole("button", { name: "Fit to view" }));
  await waitFor(() => expect(viewportScale(box)).toBeCloseTo(fitted, 2));
});

// Behavior: a tree with nothing above the selected artifact has no Ancestors
// heading, and one with nothing below it has no divider or Descendants heading.
test("a side with nothing on it has no heading", async () => {
  render(
    <MemoryRouter>
      <div style={{ width: 900 }}>
        <ProvenanceGraph
          tree={familyTree(LIBRARY, "REQ", "ancestors")}
          now={NOW}
          knownIds={new Set()}
          onOpen={() => {}}
          jobsPath="/jobs-console"
          approvalQueuePath="/approval-queue"
        />
      </div>
    </MemoryRouter>,
  );
  await waitFor(() => expect(node(/^This artifact: REQ/)).toBeVisible());

  expect(screen.queryByText("Ancestors")).toBeNull();
  expect(screen.queryByText("Descendants")).toBeNull();
});
