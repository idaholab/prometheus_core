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

/**
 * Mid-execution approval requests (docs/design/user-approval.md), keyed by id.
 *
 * Fed by the `approval_requested` / `approval_resolved` SSE events (wired into the
 * chat store's event stream) and by `GET /api/interactions?state=pending` when the
 * stream opens. Both the inline card and the background toast read from here, so an
 * answer in one place — or in another tab — updates every view.
 */

import { useSyncExternalStore } from "react";
import { api } from "@/lib/api/client";
import type { ApprovalRequestedEvent, ApprovalResolvedEvent, Interaction } from "@/lib/api/types";

export interface ApprovalEntry {
  interaction: Interaction;
  /** A POST for this request is in flight. */
  answering: boolean;
  /** Set when the answer POST failed for a reason other than "already resolved". */
  error: string | null;
}

export type ApprovalMap = ReadonlyMap<string, ApprovalEntry>;

let entries: ApprovalMap = new Map();
const listeners = new Set<() => void>();

function commit(next: Map<string, ApprovalEntry>): void {
  entries = next;
  for (const l of listeners) l();
}

function upsert(interaction: Interaction): void {
  const current = entries.get(interaction.id);
  // A resolved record never goes back to pending (a late re-send on reconnect).
  if (current && current.interaction.state !== "pending" && interaction.state === "pending") return;
  const next = new Map(entries);
  next.set(interaction.id, { interaction, answering: false, error: null, ...pickFlags(current) });
  commit(next);
}

function pickFlags(current: ApprovalEntry | undefined) {
  return current && current.interaction.state === "pending" ? { answering: current.answering } : {};
}

function onRequested(e: ApprovalRequestedEvent): void {
  upsert(e.interaction);
}

function onResolved(e: ApprovalResolvedEvent): void {
  const current = entries.get(e.interaction_id);
  if (!current) return;
  const next = new Map(entries);
  next.set(e.interaction_id, {
    interaction: {
      ...current.interaction,
      state: e.state,
      resolved_by: e.resolved_by,
      resolved_at: current.interaction.resolved_at ?? new Date().toISOString(),
    },
    answering: false,
    error: null,
  });
  commit(next);
}

/** Reload pending requests (page load, stream reopen). Never throws. */
async function reloadPending(): Promise<void> {
  try {
    for (const interaction of await api.listPendingInteractions()) upsert(interaction);
  } catch {
    /* the stream re-sends pending requests on connect as well */
  }
}

async function answer(id: string, decision: "accept" | "decline"): Promise<void> {
  const current = entries.get(id);
  if (!current || current.answering || current.interaction.state !== "pending") return;
  commit(new Map(entries).set(id, { ...current, answering: true, error: null }));
  try {
    const record = await api.answerInteraction(id, decision);
    commit(new Map(entries).set(id, { interaction: record, answering: false, error: null }));
  } catch (err) {
    const latest = entries.get(id) ?? current;
    commit(
      new Map(entries).set(id, {
        ...latest,
        answering: false,
        error: err instanceof Error ? err.message : "Could not send your answer.",
      }),
    );
  }
}

function clear(): void {
  commit(new Map());
}

export const approvalStore = {
  onRequested,
  onResolved,
  reloadPending,
  answer,
  clear,
  get(id: string): ApprovalEntry | undefined {
    return entries.get(id);
  },
};

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** All known requests (pending and resolved this session). */
export function useApprovals(): ApprovalMap {
  return useSyncExternalStore(subscribe, () => entries);
}
