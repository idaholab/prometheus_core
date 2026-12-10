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

import { Bot, User } from "lucide-react";
import type { ReactNode } from "react";
import { JobLink } from "./JobLink";
import type { JobRecord } from "./types";

/** A section's mono heading, with an optional note at the right. */
function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="m-0 font-mono text-[11px] font-normal uppercase text-base-content/70">{title}</h3>
        {note && <span className="text-[11px] text-base-content/50">{note}</span>}
      </div>
      <div className="overflow-hidden rounded-lg border border-base-content/10 bg-base-200">{children}</div>
    </section>
  );
}

/** A label and value row in a card: a 170px mono label, the value, an optional mono note. */
function Row({ label, children, note }: { label: string; children: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-b border-base-content/10 px-3.5 py-2.25 text-xs last:border-b-0">
      <span className="w-42.5 shrink-0 font-mono text-xs text-base-content/70">{label}</span>
      <span className="min-w-0 flex-1 text-xs font-medium text-base-content">{children}</span>
      {note && <span className="shrink-0 font-mono text-[11px] text-base-content/50">{note}</span>}
    </div>
  );
}

interface ProvenanceTabProps {
  record: JobRecord;
  /** The workflow's name and version, shown first in Versions. */
  workflow?: string;
  /** IDs of jobs on the page, which a link can open. */
  knownJobs: ReadonlySet<string>;
  onOpenJob: (id: string) => void;
}

/**
 * The Provenance tab (Figma J.2): the inputs as they were when the job started,
 * the version of the workflow and of each step's agent, and the event log, with
 * a person or an agent icon for who did what.
 */
export function ProvenanceTab({ record, workflow, knownJobs, onOpenJob }: ProvenanceTabProps) {
  return (
    <div className="flex flex-col gap-5">
      <Section title="Inputs" note="Frozen when the job started">
        {record.inputs.map((input) => (
          <Row
            key={input.name}
            label={input.name}
            note={
              input.file && (
                <>
                  sha256 {input.file.hash}
                  {input.file.fromJob && (
                    <>
                      {" · from "}
                      <JobLink id={input.file.fromJob} knownJobs={knownJobs} onOpenJob={onOpenJob} />
                    </>
                  )}
                </>
              )
            }
          >
            {input.file ? (
              <span className="text-xs font-medium text-primary-text">{input.value}</span>
            ) : (
              input.value
            )}
          </Row>
        ))}
      </Section>

      <Section title="Versions">
        {workflow && (
          <Row label="workflow">
            <span className="text-xs font-medium text-primary-text">{workflow}</span>
          </Row>
        )}
        {record.versions.map((version) => (
          <Row key={version.label} label={version.label} note={version.image && `img ${version.image}`}>
            {version.value}
          </Row>
        ))}
      </Section>

      <Section title="Event log" note="Person = human action · Bot = agent action">
        <ol className="m-0 list-none p-0">
          {record.events.map((event, i) => {
            const person = event.actor.kind === "person";
            const Icon = person ? User : Bot;
            return (
              <li
                key={i}
                // A person's action stands out on the darkest row (Figma J.2).
                className={`flex items-center gap-2.5 border-b border-base-content/10 px-3.5 py-2 last:border-b-0 ${person ? "bg-base-300" : ""}`}
              >
                <span className="shrink-0 font-mono text-[11px] text-base-content/50">{event.time}</span>
                <Icon aria-hidden="true" size={14} className="shrink-0 text-base-content/70" />
                <span className="sr-only">{person ? "Person" : "Agent"}: </span>
                <span className="min-w-0 text-xs text-base-content">
                  <span
                    className={`text-xs ${person ? "font-semibold" : "font-medium text-base-content/70"}`}
                  >
                    {event.actor.name}
                  </span>{" "}
                  {event.action}
                </span>
              </li>
            );
          })}
        </ol>
      </Section>
    </div>
  );
}
