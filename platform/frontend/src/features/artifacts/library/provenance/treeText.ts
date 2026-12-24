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

/* What the family tree's nodes and their popovers say (Figma K.2). */
import { formatBytes } from "@/lib/bytes";
import { createdText, waitText } from "@/features/artifacts/library/artifactLibrary";
import type { TreeNode } from "./familyTree";

/** The tone a node is drawn in: K.2's selected, pending and approved looks, or the plain one. */
export type NodeTone = "this" | "pending" | "approved" | "plain";

export interface NodeText {
  /** The caps line over the title, e.g. "Input · uploaded". */
  kicker: string;
  title: string;
  /** The line under the title, e.g. "3D facility model · 24.8 MB". */
  detail: string;
  tone: NodeTone;
}

/** The popover a node opens: its kind and ID, its name, label and value rows, and where to go next. */
export interface NodeRecord {
  kicker: string;
  /** The node's machine ID beside the kicker, e.g. "JOB-4033", shown in mono. */
  id: string;
  title: string;
  rows: { label: string; value: string }[];
  /** "open": the artifact can be opened here; "jobs" or "approvals": a link to that page. */
  action?: "open" | "jobs" | "approvals";
}

export function nodeText(node: TreeNode, now: number): NodeText {
  switch (node.kind) {
    case "artifact": {
      const { artifact, ref, role } = node;
      const pending = artifact?.review.status === "pending";
      const kicker =
        role === "this"
          ? "This artifact"
          : role === "upload"
            ? "Input · uploaded"
            : pending
              ? "Artifact · pending review"
              : "Artifact";
      // An upload says who brought it in; a job's output says how big it is.
      const detail = !artifact
        ? ref.artifact_id
        : artifact.origin.kind === "upload"
          ? `${artifact.description} · ${artifact.origin.by}`
          : `${artifact.description} · ${formatBytes(artifact.size_bytes)}`;
      const tone: NodeTone = role === "this" ? "this" : pending ? "pending" : "plain";
      return { kicker, title: ref.name, detail, tone };
    }
    case "run": {
      const parts = [node.jobId];
      if (node.run?.step) parts.push(`step ${node.run.step}`);
      if (node.at) parts.push(createdText(node.at));
      return { kicker: "Agent run", title: node.title, detail: parts.join(" · "), tone: "plain" };
    }
    case "decision": {
      const { review } = node;
      return review.status === "approved"
        ? {
            kicker: "Decision · approved",
            title: `${review.by} · Approver`,
            detail: `${review.checkpoint} · ${createdText(review.at)}`,
            tone: "approved",
          }
        : {
            kicker: "Decision · pending",
            title: review.assigned_to,
            detail: `${review.checkpoint} · waiting ${waitText(review.raised_at, now)}`,
            tone: "pending",
          };
    }
  }
}

/** What a node's popover shows, given whether its artifact can be opened from here. */
export function nodeRecord(node: TreeNode, now: number, canOpen: boolean): NodeRecord {
  switch (node.kind) {
    case "artifact": {
      const { artifact, ref, role } = node;
      const rows = artifact
        ? [
            { label: "type", value: artifact.details.format },
            { label: "size", value: formatBytes(artifact.size_bytes) },
            artifact.origin.kind === "upload"
              ? { label: "uploaded by", value: artifact.origin.by }
              : { label: "made by", value: artifact.origin.agent },
            { label: "created", value: createdText(artifact.created_at) },
          ]
        : [];
      return {
        kicker: role === "this" ? "This artifact" : "Artifact",
        id: ref.artifact_id,
        title: ref.name,
        rows,
        action: role !== "this" && canOpen ? "open" : undefined,
      };
    }
    case "run": {
      const { run } = node;
      const rows = [
        node.started_by && { label: "started by", value: node.started_by },
        run?.parameters && { label: "parameters", value: run.parameters },
        run?.image && { label: "image", value: run.image },
        run?.duration && { label: "duration", value: run.duration },
      ].filter((row): row is { label: string; value: string } => !!row);
      return {
        kicker: "Agent run",
        id: run?.step ? `${node.jobId} step ${run.step}` : node.jobId,
        title: node.title,
        rows,
        action: "jobs",
      };
    }
    case "decision": {
      const { review } = node;
      const rows =
        review.status === "approved"
          ? [
              { label: "approved by", value: review.by },
              { label: "approved", value: createdText(review.at) },
            ]
          : [
              { label: "assigned to", value: review.assigned_to },
              { label: "waiting", value: waitText(review.raised_at, now) },
            ];
      return {
        kicker: review.status === "approved" ? "Decision · approved" : "Decision · pending",
        id: review.checkpoint,
        title: review.status === "approved" ? `${review.by} · Approver` : review.assigned_to,
        rows,
        action: "approvals",
      };
    }
  }
}
