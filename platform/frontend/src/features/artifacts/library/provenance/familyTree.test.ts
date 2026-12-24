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

import { expect, test } from "vitest";
import type { ArtifactRef, LibraryArtifact } from "@/features/artifacts/library/types";
import { familyTree, familyTreeRecord, layoutTree, TREE_SIZES } from "./familyTree";

const ref = (id: string): ArtifactRef => ({ artifact_id: id, name: `${id}.json` });

/** A library artifact made by `job` from `inputs`, or uploaded when there's no job. */
function artifact(
  id: string,
  options: {
    job?: string;
    inputs?: string[];
    usedBy?: string[];
    review?: LibraryArtifact["review"];
  } = {},
): LibraryArtifact {
  const { job, inputs = [], usedBy = [], review } = options;
  return {
    artifact_id: id,
    name: `${id}.json`,
    mime_type: "application/json",
    description: id,
    tags: [],
    render_hint: "json",
    content_url: `/files/${id}`,
    size_bytes: 1024,
    origin: job
      ? { kind: "job", jobId: job, agent: `${job} agent`, step: 2 }
      : { kind: "upload", by: "M. Ortiz" },
    started_by: "Dr. A. Vance",
    created_at: "2026-11-30T08:40:00Z",
    details: { format: "JSON", checksum: "sha256 0000", scope: "Project", stored_in: "DeepLynx" },
    lineage: {
      made_from: inputs.map(ref),
      used_by: usedBy.map((jobId) => ({ jobId, label: `${jobId} label` })),
      produced: [],
    },
    review:
      review ??
      (job
        ? { status: "approved", checkpoint: `CKP-${id}`, by: "M. Ortiz", at: "2026-11-30T09:14:00Z" }
        : { status: "uploaded" }),
  };
}

const PENDING: LibraryArtifact["review"] = {
  status: "pending",
  checkpoint: "CKP-OUT",
  assigned_to: "Reviewers · MARVEL",
  raised_at: "2026-11-30T10:00:00Z",
};

/** K.2's example: two uploads into a run, the selected artifact and its approval, a later run and a pending output. */
const K2 = [
  artifact("REQ", { usedBy: ["JOB-1"] }),
  artifact("SIZING", { usedBy: ["JOB-1"] }),
  artifact("PLANT", { job: "JOB-1", inputs: ["REQ", "SIZING"], usedBy: ["JOB-2"] }),
  artifact("OUT", { job: "JOB-2", inputs: ["PLANT"], review: PENDING }),
];

const ids = (tree: ReturnType<typeof familyTree>) => tree.nodes.map((node) => `${node.id}@${node.layer}`);

// Behavior: the tree for K.2's artifact has its inputs and their job above it,
// its approval beside it, and the job that used it and that job's pending
// output, with its decision, below.
test("the K.2 tree: inputs and their run above, the later run and its output below, decisions beside", () => {
  const tree = familyTree(K2, "PLANT");

  expect(ids(tree)).toEqual([
    "artifact:PLANT@0",
    "decision:CKP-PLANT@0",
    "run:JOB-1@-1",
    "artifact:REQ@-2",
    "artifact:SIZING@-2",
    "run:JOB-2@1",
    "artifact:OUT@2",
    "decision:CKP-OUT@2",
  ]);
  expect(tree.edges.map((edge) => `${edge.from} ${edge.relation} ${edge.to}`)).toEqual([
    "artifact:PLANT approved decision:CKP-PLANT",
    "run:JOB-1 generated artifact:PLANT",
    "artifact:REQ input_to run:JOB-1",
    "artifact:SIZING input_to run:JOB-1",
    "artifact:PLANT input_to run:JOB-2",
    "artifact:OUT awaiting decision:CKP-OUT",
    "run:JOB-2 generated artifact:OUT",
  ]);
  const roles = tree.nodes.flatMap((node) =>
    node.kind === "artifact" ? [`${node.ref.artifact_id}:${node.role}`] : [],
  );
  expect(roles).toEqual(["PLANT:this", "REQ:upload", "SIZING:upload", "OUT:artifact"]);
});

// Behavior: Ancestors and Descendants each show only their side of the tree.
test("Ancestors shows only what it came from, and Descendants only what came from it", () => {
  expect(ids(familyTree(K2, "PLANT", "ancestors"))).toEqual([
    "artifact:PLANT@0",
    "decision:CKP-PLANT@0",
    "run:JOB-1@-1",
    "artifact:REQ@-2",
    "artifact:SIZING@-2",
  ]);
  expect(ids(familyTree(K2, "PLANT", "descendants"))).toEqual([
    "artifact:PLANT@0",
    "decision:CKP-PLANT@0",
    "run:JOB-2@1",
    "artifact:OUT@2",
    "decision:CKP-OUT@2",
  ]);
});

// Behavior: a depth of 1 stops after one generation each way: the job and
// its inputs above, the job and its outputs below.
test("a depth of 1 shows one generation each way", () => {
  const chain = [
    artifact("A"),
    artifact("B", { job: "J1", inputs: ["A"] }),
    artifact("C", { job: "J2", inputs: ["B"] }),
    artifact("D", { job: "J3", inputs: ["C"] }),
    artifact("E", { job: "J4", inputs: ["D"] }),
  ];

  const nodes = (depth: "1" | "2" | "all") =>
    familyTree(chain, "C", "both", depth)
      .nodes.filter((node) => node.kind === "artifact")
      .map((node) => node.id);
  expect(nodes("1")).toEqual(["artifact:C", "artifact:B", "artifact:D"]);
  expect(nodes("2")).toEqual(["artifact:C", "artifact:B", "artifact:A", "artifact:D", "artifact:E"]);
  expect(nodes("all")).toEqual(nodes("2"));
});

// Behavior: an uploaded artifact has nothing above it, and a job that used
// it but hasn't made anything yet still shows, under its label.
test("an upload has no ancestors, and a job with no outputs yet shows under its label", () => {
  const library = [artifact("UP", { usedBy: ["JOB-9"] })];

  const tree = familyTree(library, "UP");

  expect(ids(tree)).toEqual(["artifact:UP@0", "run:JOB-9@1"]);
  expect(tree.nodes[1]).toMatchObject({ kind: "run", title: "JOB-9 label", run: undefined });
});

// Behavior: an input the library doesn't have still shows, by name, and the
// tree stops there.
test("an input the library doesn't have shows by name, with nothing above it", () => {
  const library = [artifact("X", { job: "J", inputs: ["GONE"] })];

  const node = familyTree(library, "X").nodes.find((n) => n.id === "artifact:GONE");

  expect(node).toMatchObject({ kind: "artifact", role: "artifact", ref: ref("GONE"), artifact: undefined });
});

// Behavior: an artifact two branches lead to shows once, so the tree never
// repeats a node or loops.
test("an artifact reached by two branches shows once", () => {
  const library = [
    artifact("A"),
    artifact("B", { job: "J1", inputs: ["A"] }),
    artifact("C", { job: "J2", inputs: ["A"] }),
    artifact("D", { job: "J3", inputs: ["B", "C"] }),
  ];

  const tree = familyTree(library, "A");

  expect(tree.nodes.filter((node) => node.id === "artifact:D")).toHaveLength(1);
  expect(tree.edges.filter((edge) => edge.to === "run:J3").map((edge) => edge.from)).toEqual([
    "artifact:B",
    "artifact:C",
  ]);
});

// Behavior: only a job's output counts as made from an input; an upload that
// lists inputs anyway isn't drawn under them.
test("an upload that lists inputs isn't drawn as their output", () => {
  const odd = { ...artifact("ODD", { inputs: ["A"] }) };
  const tree = familyTree([artifact("A"), odd], "A");

  expect(ids(tree)).toEqual(["artifact:A@0"]);
});

// Behavior: an artifact that isn't in the library has no tree.
test("an artifact that isn't in the library has an empty tree", () => {
  expect(familyTree(K2, "NOPE")).toEqual({ nodes: [], edges: [] });
});

// Behavior: the exported record names the artifact, the view, and each node
// and edge as shown, with the run's details but not its kind twice.
test("the record lists the artifact, the view, and every node and edge", () => {
  const tree = familyTree(K2, "PLANT", "ancestors", "1");

  const record = familyTreeRecord(K2[2], tree, "ancestors", "1");

  expect(record.artifact).toEqual({ artifact_id: "PLANT", name: "PLANT.json" });
  expect(record).toMatchObject({ direction: "ancestors", depth: "1" });
  expect(record.nodes).toEqual([
    { id: "artifact:PLANT", kind: "artifact", role: "this", artifact_id: "PLANT", name: "PLANT.json" },
    {
      id: "decision:CKP-PLANT",
      kind: "decision",
      artifact_id: "PLANT",
      status: "approved",
      checkpoint: "CKP-PLANT",
      by: "M. Ortiz",
      at: "2026-11-30T09:14:00Z",
    },
    {
      id: "run:JOB-1",
      kind: "run",
      job_id: "JOB-1",
      agent: "JOB-1 agent",
      step: 2,
      parameters: undefined,
      image: undefined,
      duration: undefined,
    },
    { id: "artifact:REQ", kind: "artifact", role: "upload", artifact_id: "REQ", name: "REQ.json" },
    { id: "artifact:SIZING", kind: "artifact", role: "upload", artifact_id: "SIZING", name: "SIZING.json" },
  ]);
  expect(record.edges[0]).toEqual({ from: "artifact:PLANT", to: "decision:CKP-PLANT", relation: "approved" });
});

// Behavior: a run with no details on record exports without them.
test("a run with no details exports only its job and title", () => {
  const library = [artifact("UP", { usedBy: ["JOB-9"] })];
  const tree = familyTree(library, "UP");

  expect(familyTreeRecord(library[0], tree, "both", "all").nodes[1]).toEqual({
    id: "run:JOB-9",
    kind: "run",
    job_id: "JOB-9",
    agent: "JOB-9 label",
    step: undefined,
    parameters: undefined,
    image: undefined,
    duration: undefined,
  });
});

// Behavior: rows go top down, the selected artifact's column lines up with
// every row's center, a decision hangs to the right of its artifact, and the
// divider sits just under the selected artifact.
test("the layout centers each row, hangs decisions to the right and puts the divider under the selected artifact", () => {
  const { nodeWidth, decisionWidth, nodeHeight, gapX, decisionGap, layerHeight } = TREE_SIZES;
  const layout = layoutTree(familyTree(K2, "PLANT"));
  const at = (id: string) => layout.positions.get(id)!;

  // Two inputs side by side, centered on x = 0.
  expect(at("artifact:REQ")).toEqual({ x: -(nodeWidth * 2 + gapX) / 2, y: 0 });
  expect(at("artifact:SIZING").x).toBe(at("artifact:REQ").x + nodeWidth + gapX);
  // One node per row below, centered, a row apart.
  expect(at("run:JOB-1")).toEqual({ x: -nodeWidth / 2, y: layerHeight });
  expect(at("artifact:PLANT")).toEqual({ x: -nodeWidth / 2, y: 2 * layerHeight });
  // The decision to the right of its artifact, on its row.
  expect(at("decision:CKP-PLANT")).toEqual({ x: nodeWidth / 2 + decisionGap, y: 2 * layerHeight });
  expect(layout.left).toBe(at("artifact:REQ").x);
  expect(layout.right).toBe(nodeWidth / 2 + decisionGap + decisionWidth);
  expect(layout.dividerY).toBe(2 * layerHeight + nodeHeight + 16);
});

// Behavior: with nothing below the selected artifact there's no divider.
test("with no descendants there's no divider", () => {
  expect(layoutTree(familyTree(K2, "OUT")).dividerY).toBeNull();
});

// Behavior: an empty tree lays out to nothing.
test("an empty tree lays out to nothing", () => {
  expect(layoutTree({ nodes: [], edges: [] })).toEqual({
    positions: new Map(),
    left: 0,
    right: 0,
    dividerY: null,
  });
});
