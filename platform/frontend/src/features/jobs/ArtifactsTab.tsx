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

import { ArrowLeft, Bot, File, Upload } from "lucide-react";
import { Fragment } from "react";
import { Tag } from "@/components/ui/Tag";
import { JobLink } from "./JobLink";
import type { JobArtifact, LineageNode } from "./types";

/** One link in the chain: a step, a file (maybe from another job), a hash, or an upload. */
function Node({
  node,
  knownJobs,
  onOpenJob,
}: {
  node: LineageNode;
  knownJobs: ReadonlySet<string>;
  onOpenJob: (id: string) => void;
}) {
  const chip =
    "inline-flex items-center gap-1 rounded bg-base-300 px-1.5 py-0.5 text-[11px] text-base-content/70";
  switch (node.kind) {
    case "step":
      return (
        <span className={chip}>
          <Bot aria-hidden="true" size={12} className={node.failed ? "text-error" : ""} />
          {node.label}
        </span>
      );
    case "file":
      return (
        <>
          <span className={chip}>
            <File aria-hidden="true" size={12} />
            <span className={`text-[11px] ${node.fromJob ? "text-primary-text" : ""}`}>{node.name}</span>
          </span>
          {node.fromJob && (
            <span className={`${chip} font-mono`}>
              from <JobLink id={node.fromJob} knownJobs={knownJobs} onOpenJob={onOpenJob} />
            </span>
          )}
        </>
      );
    case "hash":
      return <span className={`${chip} font-mono`}>sha256 {node.value}</span>;
    case "upload":
      return (
        <span className={chip}>
          <Upload aria-hidden="true" size={12} />
          uploaded by {node.by}
        </span>
      );
  }
}

interface ArtifactsTabProps {
  artifacts: readonly JobArtifact[];
  usedBy: readonly string[];
  knownJobs: ReadonlySet<string>;
  onOpenJob: (id: string) => void;
}

/**
 * The Artifacts tab (Figma J.3): each output with what it was made from, back
 * to the job's inputs, and which later jobs used them.
 */
export function ArtifactsTab({ artifacts, usedBy, knownJobs, onOpenJob }: ArtifactsTabProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="m-0 font-mono text-[11px] font-normal uppercase text-base-content/70">
          Artifacts · with lineage
        </h3>
        <span className="text-[11px] text-base-content/50">Each output traced back to its inputs</span>
      </div>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {artifacts.map((artifact) => (
          <li
            key={artifact.name}
            aria-label={artifact.name}
            className="flex flex-col gap-2.5 rounded-lg border border-base-content/10 bg-base-200 px-3.5 py-3"
          >
            <span className="flex items-center gap-2.5">
              <File aria-hidden="true" size={16} className="shrink-0 text-base-content/70" />
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-base-content">
                {artifact.name}
              </span>
              <Tag label={artifact.type} mono />
              <span
                className={`shrink-0 text-[11px] ${artifact.outcome?.failed ? "text-error" : "text-base-content/50"}`}
              >
                Step {artifact.step}
                {artifact.outcome && ` · ${artifact.outcome.label}`}
              </span>
            </span>
            {artifact.madeFrom && artifact.madeFrom.length > 0 && (
              <span className="flex flex-col gap-1.5">
                <span className="font-mono text-[10px] uppercase text-base-content/50">Made from</span>
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                  {artifact.madeFrom.map((node, i) => (
                    <Fragment key={i}>
                      {i > 0 && (
                        <ArrowLeft role="img" aria-label="from" size={12} className="text-base-content/50" />
                      )}
                      <Node node={node} knownJobs={knownJobs} onOpenJob={onOpenJob} />
                    </Fragment>
                  ))}
                </span>
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="m-0 flex items-baseline gap-2 rounded-lg border border-dashed border-base-content/10 px-3.5 py-2.5 text-xs text-base-content">
        <span className="font-mono text-[10px] uppercase text-base-content/50">Used by</span>
        {usedBy.length === 0 ? (
          "No later jobs used these outputs."
        ) : (
          <span className="flex flex-wrap gap-2">
            {usedBy.map((id) => (
              <JobLink key={id} id={id} knownJobs={knownJobs} onOpenJob={onOpenJob} />
            ))}
          </span>
        )}
      </p>
    </div>
  );
}
