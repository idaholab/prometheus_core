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
  Download,
  LoaderCircle,
  MessageSquare,
  RotateCcw,
  ShieldAlert,
  SquareArrowOutUpRight,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/Button";
import { DetailsPopover } from "@/components/ui/DetailsPopover";
import { StatusPill } from "@/components/ui/StatusPill";
import { StatusStrip, type StatusStripTone } from "@/components/ui/StatusStrip";
import { Tabs } from "@/components/ui/Tabs";
import { ArtifactsSoFar } from "./ArtifactsSoFar";
import { ArtifactsTab } from "./ArtifactsTab";
import { CancelJobDialog } from "./CancelJobDialog";
import { canCancel, stripText, stripTone, timeLabel } from "./jobStatus";
import { pillFor } from "./jobProgress";
import {
  defaultTab,
  detailTabs,
  downloadFile,
  exportRecord,
  hasEnded,
  popoverFor,
  type DetailTab,
} from "./jobRecord";
import { ProvenanceTab } from "./ProvenanceTab";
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
  neutral: <LoaderCircle size={16} className="text-primary-text motion-safe:animate-spin" />,
  success: <CircleCheck size={16} className="text-success-text" />,
  warning: <ShieldAlert size={16} className="text-warning-text" />,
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
  /** Runs the job again with the same inputs. */
  onRerun: (id: string) => void;
  /** Opens another job, e.g. one a record links to. */
  onOpenJob: (id: string) => void;
  /** IDs of the jobs on the page, which a record's links can open. */
  knownJobs: ReadonlySet<string>;
  /** When set, the panel focuses its heading as it opens and clears it: the
   *  control that opened it, in the job before, is gone. */
  focusOnOpenRef?: { current: boolean };
}

/**
 * The selected job (Figma J.1 to J.8): its header and actions, the status
 * strip and its details popover, and the Steps, Artifacts and Provenance tabs.
 * The panel is keyed by job, so switching jobs opens each on its own default tab.
 */
export function JobDetail({
  job,
  paths,
  onCancel,
  onRerun,
  onOpenJob,
  knownJobs,
  focusOnOpenRef,
}: JobDetailProps) {
  const [confirming, setConfirming] = useState(false);
  const [tab, setTab] = useState<DetailTab>(() => defaultTab(job));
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
  useEffect(() => {
    if (!focusOnOpenRef?.current) return;
    focusOnOpenRef.current = false;
    heading.current?.focus();
  }, [focusOnOpenRef]);
  const detail = job.detail;
  const tabs = detailTabs(job);
  const popover = popoverFor(job);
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
                  className="text-xs leading-4 font-medium text-primary-text hover:underline"
                >
                  {detail.source.name}
                </Link>
              </Meta>
            ) : (
              <Meta label="From chat">
                <Link
                  to={paths.conversation}
                  className="text-xs leading-4 font-medium text-primary-text hover:underline"
                >
                  {detail.source.name}
                </Link>
              </Meta>
            )}
            <Meta label="Started by">{detail.startedBy}</Meta>
            <Meta label="Started">{detail.started}</Meta>
            {/* An ended job's own run time when it has one; else the card's time, labeled by status. */}
            <Meta label={detail.duration ? "Duration" : timeLabel(job.status)}>
              {detail.duration ?? job.time}
            </Meta>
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
          {hasEnded(job.status) && (
            <span className="ml-auto flex gap-2">
              <Button
                label="Export record"
                size="sm"
                outline
                icon={<Download size={14} />}
                onClick={() => downloadFile(`${job.id}.json`, exportRecord(job))}
              />
              <Button
                label="Re-run"
                size="sm"
                variant="primary"
                icon={<RotateCcw size={14} />}
                onClick={() => onRerun(job.id)}
              />
            </span>
          )}
        </div>
      </header>

      <StatusStrip
        tone={tone}
        text={stripText(job)}
        icon={canceled ? <Ban size={16} className="text-base-content/70" /> : STRIP_ICON[tone]}
        trailing={
          <>
            {(job.status === "running" || job.status === "failed") && job.segments && (
              <span className="w-24">
                <StepBar segments={job.segments} />
              </span>
            )}
            {popover && <DetailsPopover label={popover.label} content={popover.content} />}
          </>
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
          {tabs.length > 1 ? (
            <Tabs label="Job details" tabs={tabs} selected={tab} onChange={setTab} panelId="job-tab" />
          ) : (
            // One tab on its own would be a control that does nothing, so a job
            // with only Steps shows it as Figma's selected tab, over the rule.
            <div className="border-b border-base-content/10">
              <h3 className="m-0 inline-block border-b-2 border-primary-mark px-0.5 pt-0.5 pb-2.5 text-[13px] font-semibold text-base-content">
                Steps
              </h3>
            </div>
          )}
          <div
            id="job-tab"
            role={tabs.length > 1 ? "tabpanel" : undefined}
            // Tabs puts no ids on its tabs, so the panel is named by the selected tab's label
            aria-label={tabs.length > 1 ? tabs.find((t) => t.id === tab)?.label : undefined}
            className="flex flex-col gap-5"
          >
            {tab === "steps" && (
              <>
                <StepsTab detail={detail} byStage={Boolean(job.byStage)} />
                <ArtifactsSoFar artifacts={detail.artifacts} />
              </>
            )}
            {tab === "artifacts" && (
              <ArtifactsTab
                artifacts={detail.artifacts}
                usedBy={detail.record?.usedBy ?? []}
                knownJobs={knownJobs}
                onOpenJob={onOpenJob}
              />
            )}
            {tab === "provenance" && detail.record && (
              <ProvenanceTab
                record={detail.record}
                workflow={detail.source.kind === "workflow" ? detail.source.name : undefined}
                knownJobs={knownJobs}
                onOpenJob={onOpenJob}
              />
            )}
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
