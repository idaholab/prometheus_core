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

import { useEffect, useRef, useState } from "react";
import { PauseCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Markdown } from "@/components/ui/Markdown";
import type { Interaction } from "@/lib/api/types";
import { expiryNotice, formatClock, resultLine } from "./expiry";
import { useApprovalFocusTarget } from "./focus";
import { askNotificationPermission } from "./notifications";
import { useAnswerApproval, type ApprovalEntry } from "./useApprovals";

/** Re-renders once when the expiry notice is due — a fixed time, not a countdown. */
function useExpiryNotice(interaction: Interaction): boolean {
  const [now, setNow] = useState(() => Date.now());
  const { show, changesInMs } = expiryNotice(interaction, now);
  useEffect(() => {
    if (changesInMs === null) return;
    const timer = setTimeout(() => setNow(Date.now()), changesInMs);
    return () => clearTimeout(timer);
  }, [changesInMs]);
  return show;
}

function who(interaction: Interaction): string {
  return interaction.skill ? `${interaction.agent} · ${interaction.skill}` : interaction.agent;
}

/** The inline Accept/Decline card, or its one-line result once resolved. */
export function ApprovalCard({ entry }: { entry: ApprovalEntry }) {
  const { interaction, answering, error } = entry;
  const showNotice = useExpiryNotice(interaction);
  const answer = useAnswerApproval();
  const resolved = interaction.state !== "pending";
  // The card or its result line: what "Open conversation" focuses, and where focus
  // goes when an answer given here collapses the card (its buttons unmount).
  const focusTarget = useRef<HTMLDivElement>(null);
  useApprovalFocusTarget(interaction.id, focusTarget);
  const answeredHere = useRef(false);
  useEffect(() => {
    if (!resolved || !answeredHere.current) return;
    answeredHere.current = false;
    const active = document.activeElement;
    if (!active || active === document.body) focusTarget.current?.focus();
  }, [resolved]);
  const answerHere = (decision: "accept" | "decline") => {
    askNotificationPermission();
    answeredHere.current = true;
    void answer(interaction.id, decision);
  };

  if (resolved) {
    return (
      <div ref={focusTarget} tabIndex={-1} role="status" className="text-xs text-content-subtle">
        {resultLine(interaction)}
      </div>
    );
  }
  return (
    <div
      ref={focusTarget}
      tabIndex={-1}
      role="group"
      aria-label="Approval request"
      className="mt-2 max-w-xl space-y-3 rounded-xl border border-line-warning bg-base-200 p-4"
    >
      <p className="flex items-center gap-2 text-sm font-medium">
        <PauseCircle size={16} className="text-warning-ink" aria-hidden />
        {who(interaction)} asks for your approval
      </p>
      <div className="text-sm [&_a]:underline [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-5">
        <Markdown untrusted>{interaction.message}</Markdown>
      </div>
      {showNotice && (
        <p className="text-xs text-content-muted">
          This prompt will expire and auto-decline at {formatClock(interaction.expires_at)}.
        </p>
      )}
      {error && <p className="text-xs text-error">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button
          outline
          size="sm"
          label="Decline"
          disabled={answering}
          onClick={() => answerHere("decline")}
        />
        <Button
          variant="primary"
          size="sm"
          label="Accept"
          disabled={answering}
          onClick={() => answerHere("accept")}
        />
      </div>
    </div>
  );
}
