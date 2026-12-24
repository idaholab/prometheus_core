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

/* An artifact's family tree (Figma K.2), worked out from the library: going
 * up, the job that made it and that job's inputs; going down, the jobs that
 * took it as an input and what they made. Each reviewed artifact has its
 * decision beside it. Placeholder lineage until a lineage API exists. */
import type {
  ArtifactRef,
  ArtifactReview,
  ArtifactRun,
  LibraryArtifact,
} from "@/features/artifacts/library/types";

/** Which part of the tree shows: what it came from, what came from it, or both. */
export type TreeDirection = "ancestors" | "both" | "descendants";
/** How many generations show each way (an artifact, its job, the job's inputs is one), or all. */
export type TreeDepth = "1" | "2" | "all";

/** Which part of the family tree shows, and how many generations each way. */
export interface ProvenanceView {
  direction: TreeDirection;
  depth: TreeDepth;
}

export const DEFAULT_PROVENANCE_VIEW: ProvenanceView = { direction: "both", depth: "all" };

/** What an artifact node is: the one the tree is for, an uploaded input, or any other. */
export type ArtifactRole = "this" | "upload" | "artifact";

/** The verb on an edge (Figma K.2): an input went into a job, a job made an artifact, or a review. */
export type TreeRelation = "input_to" | "generated" | "approved" | "awaiting";

interface NodeBase {
  id: string;
  /** Rows from the top: 0 is the selected artifact, ancestors are negative, descendants positive. */
  layer: number;
}

export type TreeNode =
  | (NodeBase & {
      kind: "artifact";
      ref: ArtifactRef;
      /** Missing when the lineage names an artifact the library doesn't have. */
      artifact?: LibraryArtifact;
      role: ArtifactRole;
    })
  | (NodeBase & {
      kind: "run";
      jobId: string;
      /** The agent that ran, or the job's label when the library has nothing it made. */
      title: string;
      run?: ArtifactRun;
      started_by?: string;
      /** ISO time of an artifact the run made. */
      at?: string;
    })
  | (NodeBase & {
      kind: "decision";
      /** The artifact it reviews. */
      artifactId: string;
      review: Extract<ArtifactReview, { status: "approved" | "pending" }>;
    });

export interface TreeEdge {
  id: string;
  from: string;
  to: string;
  relation: TreeRelation;
}

export interface FamilyTree {
  nodes: TreeNode[];
  edges: TreeEdge[];
}

const artifactNodeId = (id: string) => `artifact:${id}`;
const runNodeId = (jobId: string) => `run:${jobId}`;

/** The artifact's family tree, centered on `selectedId`. Empty when it isn't in the library. */
export function familyTree(
  library: readonly LibraryArtifact[],
  selectedId: string,
  direction: TreeDirection = "both",
  depth: TreeDepth = "all",
): FamilyTree {
  const byId = new Map(library.map((artifact) => [artifact.artifact_id, artifact]));
  const selected = byId.get(selectedId);
  if (!selected) return { nodes: [], edges: [] };

  const nodes = new Map<string, TreeNode>();
  const edges = new Map<string, TreeEdge>();
  // Each generation is two layers: an artifact's job, then the job's inputs (or outputs).
  const maxLayer = depth === "all" ? Infinity : Number(depth) * 2;

  const addEdge = (from: string, to: string, relation: TreeRelation) => {
    const id = `${from}->${to}`;
    if (!edges.has(id)) edges.set(id, { id, from, to, relation });
  };

  /** Adds an artifact node (and its decision); returns false when it was already there. */
  const addArtifact = ({ artifact_id, name }: ArtifactRef, layer: number): boolean => {
    // Only the ID and name, even when handed a whole library artifact.
    const ref = { artifact_id, name };
    const id = artifactNodeId(artifact_id);
    if (nodes.has(id)) return false;
    const artifact = byId.get(ref.artifact_id);
    const role: ArtifactRole =
      ref.artifact_id === selectedId ? "this" : artifact?.origin.kind === "upload" ? "upload" : "artifact";
    nodes.set(id, { kind: "artifact", id, layer, ref, artifact, role });
    const review = artifact?.review;
    if (review && review.status !== "uploaded") {
      const decisionId = `decision:${review.checkpoint}`;
      nodes.set(decisionId, { kind: "decision", id: decisionId, layer, artifactId: ref.artifact_id, review });
      addEdge(id, decisionId, review.status === "approved" ? "approved" : "awaiting");
    }
    return true;
  };

  const addRun = (jobId: string, layer: number, title: string, maker?: LibraryArtifact) => {
    const id = runNodeId(jobId);
    if (nodes.has(id)) return id;
    const run = maker?.origin.kind === "job" ? maker.origin : undefined;
    nodes.set(id, {
      kind: "run",
      id,
      layer,
      jobId,
      title,
      run,
      started_by: maker?.started_by,
      at: maker?.created_at,
    });
    return id;
  };

  addArtifact(selected, 0);

  if (direction !== "descendants") {
    // Up: the job that made each artifact, then that job's inputs.
    const queue: { artifact: LibraryArtifact; layer: number }[] = [{ artifact: selected, layer: 0 }];
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { artifact, layer } = next;
      if (artifact.origin.kind !== "job" || -(layer - 2) > maxLayer) continue;
      const runId = addRun(artifact.origin.jobId, layer - 1, artifact.origin.agent, artifact);
      addEdge(runId, artifactNodeId(artifact.artifact_id), "generated");
      for (const input of artifact.lineage.made_from) {
        const added = addArtifact(input, layer - 2);
        addEdge(artifactNodeId(input.artifact_id), runId, "input_to");
        const known = byId.get(input.artifact_id);
        if (added && known) queue.push({ artifact: known, layer: layer - 2 });
      }
    }
  }

  if (direction !== "ancestors") {
    // Down: the jobs that took each artifact as an input, then what they made from it.
    const queue: { artifact: LibraryArtifact; layer: number }[] = [{ artifact: selected, layer: 0 }];
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { artifact, layer } = next;
      if (layer + 2 > maxLayer) continue;
      const outputs = library.filter((other) =>
        other.lineage.made_from.some((input) => input.artifact_id === artifact.artifact_id),
      );
      for (const output of outputs) {
        // Only a job's output names inputs; an upload has none.
        const origin = output.origin;
        if (origin.kind !== "job") continue;
        const runId = addRun(origin.jobId, layer + 1, origin.agent, output);
        addEdge(artifactNodeId(artifact.artifact_id), runId, "input_to");
        if (addArtifact(output, layer + 2)) queue.push({ artifact: output, layer: layer + 2 });
        addEdge(runId, artifactNodeId(output.artifact_id), "generated");
      }
      // A job that used it but has made nothing in the library yet.
      for (const job of artifact.lineage.used_by) {
        const runId = addRun(job.jobId, layer + 1, job.label);
        addEdge(artifactNodeId(artifact.artifact_id), runId, "input_to");
      }
    }
  }

  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

/** The node and edge list as a record to download (Export record), in the order they show. */
export function familyTreeRecord(
  artifact: LibraryArtifact,
  tree: FamilyTree,
  direction: TreeDirection,
  depth: TreeDepth,
) {
  return {
    artifact: { artifact_id: artifact.artifact_id, name: artifact.name },
    direction,
    depth,
    nodes: tree.nodes.map((node) => {
      switch (node.kind) {
        case "artifact":
          return { id: node.id, kind: node.kind, role: node.role, ...node.ref };
        case "run": {
          const { step, parameters, image, duration } = node.run ?? {};
          return {
            id: node.id,
            kind: node.kind,
            job_id: node.jobId,
            agent: node.title,
            step,
            parameters,
            image,
            duration,
          };
        }
        case "decision":
          return { id: node.id, kind: node.kind, artifact_id: node.artifactId, ...node.review };
      }
    }),
    edges: tree.edges.map(({ from, to, relation }) => ({ from, to, relation })),
  };
}

/** Node sizes and gaps, in px: K.2's, with nodes wide enough for their longest kicker. */
export const TREE_SIZES = {
  nodeWidth: 232,
  decisionWidth: 200,
  nodeHeight: 74,
  gapX: 72,
  decisionGap: 61,
  layerHeight: 128,
} as const;

/** How far the divider sits under the selected artifact. */
const DIVIDER_GAP = 16;

export interface TreeLayout {
  positions: Map<string, { x: number; y: number }>;
  /** The left and right edges of everything drawn. */
  left: number;
  right: number;
  /** Where the ancestors and descendants divide, under the selected artifact; null with no descendants. */
  dividerY: number | null;
}

/**
 * Where each node goes: one row per layer, top down. In a row, artifacts and
 * runs sit side by side, centered on the same line as every other row, and an
 * artifact's decision hangs off its right (as K.2 has it).
 */
export function layoutTree(tree: FamilyTree): TreeLayout {
  const { nodeWidth, decisionWidth, nodeHeight, gapX, decisionGap, layerHeight } = TREE_SIZES;
  const positions = new Map<string, { x: number; y: number }>();
  const layers = [...new Set(tree.nodes.map((node) => node.layer))].sort((a, b) => a - b);
  const top = layers[0] ?? 0;
  let left = 0;
  let right = 0;
  for (const layer of layers) {
    const y = (layer - top) * layerHeight;
    const row = tree.nodes.filter((node) => node.layer === layer && node.kind !== "decision");
    let x = 0;
    for (const node of row) {
      positions.set(node.id, { x, y });
      x += nodeWidth;
      const decision = tree.nodes.find(
        (other) => other.kind === "decision" && other.artifactId === artifactId(node),
      );
      if (decision) {
        positions.set(decision.id, { x: x + decisionGap, y });
        x += decisionGap + decisionWidth;
      }
      x += gapX;
    }
    // Center the row's artifacts and runs (not the decisions) on x = 0.
    const lastPrimary = positions.get(row[row.length - 1].id)!.x + nodeWidth;
    const shift = -lastPrimary / 2;
    for (const node of tree.nodes.filter((other) => other.layer === layer)) {
      const at = positions.get(node.id)!;
      at.x += shift;
      left = Math.min(left, at.x);
      right = Math.max(right, at.x + (node.kind === "decision" ? decisionWidth : nodeWidth));
    }
  }
  const hasDescendants = layers.some((layer) => layer > 0);
  // Just under the selected artifact, so the edge label below it sits on the descendants' side (K.2).
  const dividerY = hasDescendants ? -top * layerHeight + nodeHeight + DIVIDER_GAP : null;
  return { positions, left, right, dividerY };
}

const artifactId = (node: TreeNode) => (node.kind === "artifact" ? node.ref.artifact_id : undefined);
