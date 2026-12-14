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
 * Chat-history list rendered in `LeftPanel`'s sidebar.
 *
 * Reads `GET /api/conversations/recent` (already user-scoped server-side —
 * see `backend/app/routers/conversations.py`) from the RTK Query cache
 * (`features/chat/chatApi.ts`). The list refetches through its tag: a new or
 * resumed session, a rename or delete, and a turn or task that ends on the event
 * stream all invalidate it. While a new chat's first turn runs and the server
 * list lacks the chat, a local pending row stands in for it at the top
 * (`features/chat/store/pendingHistoryRow.ts`), and the server row replaces it
 * once a refetch lists it. Degrades to the header alone when Redis is
 * unavailable or the request fails, matching the endpoint's graceful-degrade shape.
 * Opening a row calls `onOpenConversation` first, so the shell shows Home.
 *
 * `turn_done` reaches only the turn's own session, so a conversation's turn
 * running elsewhere (another device) wouldn't otherwise clear its "pending" badge
 * (`ConversationSummary.pending`, from `agent:status:{id}`) until something else
 * refetched the list. While any row is pending, a short poll picks that up
 * without needing full per-conversation live tracking (see the "Prometheus Chat
 * History Pending Response Handling" note for why that's future work, not this).
 */

import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { chatApi, useGetRecentConversationsQuery } from "./chatApi";
import { chatStore, useChatState } from "./store/chat";
import { withPendingRow } from "./store/pendingHistoryRow";
import { ChatHistoryItem } from "./ChatHistoryItem";

export const PENDING_POLL_MS = 8000;

interface Props {
  onNewChat: () => void;
  onOpenConversation: () => void;
}

export function ChatHistory({ onNewChat, onOpenConversation }: Props) {
  const { conversationId, resumingConversationId, items, awaiting } = useChatState();
  // Read here, ahead of the subscription below, so its polling can depend on the rows.
  // RTK keeps a failed load's error while the list refetches, so a failure keeps the
  // header-only state until a load succeeds.
  const list = chatApi.endpoints.getRecentConversations.useQueryState(undefined);
  // The local pending row is merged only for `available: true`, so a Valkey outage
  // keeps the header-only state.
  const conversations = !list.error && list.data?.available ? list.data.conversations : null;
  // Ids deleted here, so a deleted open conversation gets no local pending row back.
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(() => new Set());

  const firstUser = items.find((it) => it.kind === "user");
  const firstQuery = firstUser?.kind === "user" ? firstUser.text : null;
  const rows = useMemo(
    () =>
      conversations
        ? withPendingRow(conversations, {
            conversationId: conversationId && !deletedIds.has(conversationId) ? conversationId : null,
            firstQuery,
            awaiting,
            now: new Date().toISOString(),
          })
        : [],
    [conversations, conversationId, deletedIds, firstQuery, awaiting],
  );

  const anyPending = rows.some((c) => c.pending);
  useGetRecentConversationsQuery(undefined, { pollingInterval: anyPending ? PENDING_POLL_MS : 0 });

  return (
    <div className="flex flex-col gap-2 pb-3">
      <h2 className="m-0 px-1 text-[11px] font-semibold text-content-subtle">Chat History</h2>
      <button
        onClick={onNewChat}
        className="flex items-center gap-1.5 px-1 text-xs text-content-subtle transition-colors hover:text-base-content cursor-pointer"
      >
        <Plus size={12} />
        New Chat
      </button>

      {rows.length > 0 && (
        <div className="flex flex-col gap-0.5">
          {rows.map((c) => (
            <ChatHistoryItem
              key={c.conversation_id}
              conversation={c}
              // `conversationId` only flips once the resume resolves, so during the
              // fetch prefer the id being loaded — otherwise the row the user just
              // clicked sits unhighlighted for the whole round trip.
              active={c.conversation_id === (resumingConversationId ?? conversationId)}
              onSelect={() => {
                onOpenConversation();
                void chatStore.loadConversation(c.conversation_id);
              }}
              onDeleted={() => setDeletedIds((prev) => new Set(prev).add(c.conversation_id))}
              onDeleteFailed={() =>
                setDeletedIds((prev) => {
                  const next = new Set(prev);
                  next.delete(c.conversation_id);
                  return next;
                })
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
