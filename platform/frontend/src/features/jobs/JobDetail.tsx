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

import {
  ArrowRight,
  Ban,
  CircleCheck,
  CircleStop,
  CircleX,
  LoaderCircle,
  MessageSquare,
  ShieldAlert,
  SquareArrowOutUpRight,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/StatusPill";
import { StatusStrip, type StatusStripTone } from "@/components/ui/StatusStrip";
import { ArtifactsSoFar } from "./ArtifactsSoFar";
import { CancelJobDialog } from "./CancelJobDialog";
import { canCancel, stripText, stripTone, timeLabel } from "./jobStatus";
import { pillFor } from "./jobProgress";
import { StepBar } from "./StepBar";
import { StepsTab } from "./StepsTab";
import type { Job } from "./types";

/** Where the detail's links and buttons go. */
export interface JobDetailPaths {
  conversation: string;
  workflows: string;
  approvalQueue: string;
}

/** The strip's icon per tone; a running job's spins. */
const STRIP_ICON: Record<StatusStripTone, ReactNode> = {
  neutral: <LoaderCircle size={16} className="text-primary motion-safe:animate-spin" />,
  success: <CircleCheck size={16} className="text-success" />,
  warning: <ShieldAlert size={16} className="text-warning" />,
  error: <CircleX size={16} className="text-error" />,
};

/**
 * A label and value pair in the header's meta rows: same size and baseline
 * (mono label, medium value). A term and its definition, with the definition
 * named by its term, so "Started by" reads with its value.
 */
function Meta({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex items-baseline gap-1.5 text-xs leading-4">
      <dt id={id} className="font-mono text-xs leading-4 uppercase text-base-content/50">
        {label}
      </dt>
      <dd aria-labelledby={id} className="m-0 text-xs leading-4 font-medium text-base-content">
        {children}
      </dd>
    </div>
  );
}

interface JobDetailProps {
  job: Job;
  paths: JobDetailPaths;
  onCancel: (id: string) => void;
}

/**
 * The selected job (Figma J.1, J.4, J.8): its header and actions, the status
 * strip, and the Steps tab with the artifacts made so far.
 */
export function JobDetail({ job, paths, onCancel }: JobDetailProps) {
  const [confirming, setConfirming] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // Set when the user confirms a cancel. The Cancel job button that opened the
  // dialog is gone once the job is canceled, so focus goes to the job's heading
  // rather than falling back to the page. This effect runs after the dialog's
  // own close, since a child's effects run before its parent's.
  const focusAfterCancel = useRef(false);
  useEffect(() => {
    if (focusAfterCancel.current && job.status === "canceled") {
      focusAfterCancel.current = false;
      heading.current?.focus();
    }
  }, [job.status]);
  const detail = job.detail;
  const tone = stripTone(job.status);
  const canceled = job.status === "canceled";

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-2.5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="font-mono text-[11px] text-base-content/70">{job.id}</span>
            <h2 ref={heading} tabIndex={-1} className="m-0 text-lg font-bold text-base-content outline-none">
              {job.title}
            </h2>
          </div>
          <StatusPill {...pillFor(job.status)} />
        </div>
        {detail && (
          <dl className="m-0 flex flex-wrap gap-x-5 gap-y-1.5">
            {detail.source.kind === "workflow" ? (
              <Meta label="Workflow">
                <Link
                  to={paths.workflows}
                  className="text-xs leading-4 font-medium text-primary hover:underline"
                >
                  {detail.source.name}
                </Link>
              </Meta>
            ) : (
              <Meta label="From chat">
                <Link
                  to={paths.conversation}
                  className="text-xs leading-4 font-medium text-primary hover:underline"
                >
                  {detail.source.name}
                </Link>
              </Meta>
            )}
            <Meta label="Started by">{detail.startedBy}</Meta>
            <Meta label="Started">{detail.started}</Meta>
            <Meta label={timeLabel(job.status)}>{job.time}</Meta>
          </dl>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            label="Open conversation"
            size="sm"
            outline
            icon={<MessageSquare size={14} />}
            navTo={paths.conversation}
          />
          {detail?.source.kind === "workflow" && (
            <Button
              label="View workflow"
              size="sm"
              outline
              icon={<SquareArrowOutUpRight size={14} />}
              navTo={paths.workflows}
            />
          )}
          {canCancel(job.status) && (
            <Button
              label="Cancel job"
              size="sm"
              variant="error"
              outline
              icon={<CircleStop size={14} />}
              onClick={() => setConfirming(true)}
              className="ml-auto"
            />
          )}
        </div>
      </header>

      <StatusStrip
        tone={tone}
        text={stripText(job)}
        icon={canceled ? <Ban size={16} className="text-base-content/70" /> : STRIP_ICON[tone]}
        trailing={
          job.status === "running" && job.segments ? (
            <span className="w-24">
              <StepBar segments={job.segments} />
            </span>
          ) : undefined
        }
        action={
          job.status === "needs-input" ? (
            <Button
              label="Review in Approval Queue"
              size="sm"
              variant="warning"
              icon={<ArrowRight size={14} />}
              navTo={paths.approvalQueue}
            />
          ) : undefined
        }
      />

      {detail && (
        <>
          {/* The Steps tab, drawn as Figma's selected tab over the row's rule. It
              becomes a real Tabs row when PPLT-554 adds Artifacts and Provenance;
              one tab on its own would be a control that does nothing. */}
          <div className="border-b border-base-content/10">
            <h3 className="m-0 inline-block border-b-2 border-primary px-0.5 pt-0.5 pb-2.5 text-[13px] font-semibold text-base-content">
              Steps
            </h3>
          </div>
          <div className="flex flex-col gap-5">
            <StepsTab detail={detail} byStage={Boolean(job.byStage)} />
            <ArtifactsSoFar artifacts={detail.artifacts} />
          </div>
        </>
      )}

      <CancelJobDialog
        open={confirming}
        jobId={job.id}
        title={job.title}
        onKeep={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          focusAfterCancel.current = true;
          onCancel(job.id);
        }}
      />
    </div>
  );
}
