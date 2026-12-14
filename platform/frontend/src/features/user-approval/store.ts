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
 * Fed by the `approval_requested` / `approval_resolved` SSE events (subscribed to the
 * app's event stream by `connect()`, which the signed-in shell, `LayoutApp`, calls) and by
 * `GET /api/interactions?state=pending` when the stream opens. Both the inline card and
 * the background toast read from here, so an answer in one place — or in another tab —
 * updates every view.
 *
 * Not on RTK Query yet, as the README ("Server data") records: PPLT-530 moves these
 * records into the RTK Query cache, with the events updating it, once chat has the
 * stream-to-cache bridge (PPLT-529). Until then this store lives with the signed-in
 * shell (`LayoutApp` calls `connect()` on mount and `disconnect()` on unmount) and is
 * torn down when a session ends (`endSession` calls `disconnect()` and `clear()`), and
 * components should use only this feature's hooks, so the move does not touch them.
 */

import { useSyncExternalStore } from "react";
import { api } from "@/lib/api/client";
import { eventStream } from "@/lib/api/stream";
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
/** Bumped by `clear()`, so a request started before it cannot write the previous
 * user's records back into the emptied store. */
let generation = 0;
const listeners = new Set<() => void>();
let unsubscribeStream: (() => void) | null = null;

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

/** Reload pending requests (page load, stream reopen) and reconcile. Never throws.
 *
 * The bus does not replay events missed while the stream was down, so a request that
 * was answered elsewhere, expired or cancelled meanwhile is only noticed by its absence
 * here. Such an entry is dropped: the list does not say how it ended. Only entries that
 * were pending before the GET started are dropped, so an `approval_requested` that
 * arrives meanwhile is kept, and one with an answer in flight is left to its POST. */
async function reloadPending(): Promise<void> {
  const gen = generation;
  const before = [...entries.values()]
    .filter((e) => e.interaction.state === "pending")
    .map((e) => e.interaction.id);
  let pending: Interaction[];
  try {
    pending = await api.listPendingInteractions();
  } catch {
    return; // the stream re-sends pending requests on connect as well
  }
  if (gen !== generation) return;
  for (const interaction of pending) upsert(interaction);
  const listed = new Set(pending.map((i) => i.id));
  const gone = before.filter((id) => {
    const e = entries.get(id);
    return e && e.interaction.state === "pending" && !e.answering && !listed.has(id);
  });
  if (gone.length === 0) return;
  const next = new Map(entries);
  for (const id of gone) next.delete(id);
  commit(next);
}

async function answer(id: string, decision: ApprovalDecision): Promise<void> {
  const current = entries.get(id);
  if (!current || current.answering || current.interaction.state !== "pending") return;
  const gen = generation;
  commit(new Map(entries).set(id, { ...current, answering: true, error: null }));
  try {
    const record = await api.answerInteraction(id, decision);
    if (gen !== generation) return; // signed out meanwhile
    commit(new Map(entries).set(id, { interaction: record, answering: false, error: null }));
  } catch (err) {
    const latest = entries.get(id);
    if (gen !== generation || !latest) return;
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
  generation += 1;
  commit(new Map());
}

/** Subscribe to the event stream, once. On every (re)connect the stream re-sends pending
 * requests; the REST reload on every connect follows docs/design/user-approval.md
 * (section 5.3), costs one small GET and drops requests that left `pending` while the
 * stream was down. */
function connect(): void {
  if (unsubscribeStream) return;
  unsubscribeStream = eventStream.subscribe({
    onApprovalRequested: onRequested,
    onApprovalResolved: onResolved,
    onOpen: () => void reloadPending(),
  });
}

function disconnect(): void {
  unsubscribeStream?.();
  unsubscribeStream = null;
}

export const approvalStore = {
  onRequested,
  onResolved,
  reloadPending,
  connect,
  disconnect,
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

export type ApprovalDecision = "accept" | "decline";

/** Accept or decline a request. Progress and errors show on its entry in
 * `useApprovals()`. A hook, so components don't depend on where the records live. */
export function useAnswerApproval(): (id: string, decision: ApprovalDecision) => Promise<void> {
  return answer;
}
