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
import type { Interaction } from "@/lib/api/types";
import { formatClock } from "./expiry";
import { requestApprovalFocus } from "./focus";
import { askNotificationPermission } from "./notifications";
import { useAnswerApproval, useApprovals } from "./useApprovals";

function useTabHidden(): boolean {
  const [hidden, setHidden] = useState(() => document.visibilityState === "hidden");
  useEffect(() => {
    const onChange = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return hidden;
}

/** The message's first line without its Markdown syntax: a leading quote, heading or
 * list marker, and bold or code marks. Everything else stays, so `my_data.csv`,
 * `run_transient` and `x > 5` reach the toast and the notification unchanged. */
function firstLine(markdown: string): string {
  const line = markdown.split("\n").find((l) => l.trim()) ?? "";
  return line
    .replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+)?/, "")
    .replace(/\*\*|`/g, "")
    .trim();
}

/** Browser notifications for pending requests while the tab is hidden, once the user
 * has granted permission (asked on their first answer, see `notifications.ts`). */
function useBrowserNotifications(pending: Interaction[], hidden: boolean, onOpen: (i: Interaction) => void) {
  const shown = useRef(new Map<string, Notification>());
  const supported = typeof window !== "undefined" && "Notification" in window;
  // A click calls the latest onOpen, not the one from the render that made the notification.
  const onOpenRef = useRef(onOpen);
  useEffect(() => {
    onOpenRef.current = onOpen;
  }, [onOpen]);

  // Close what is still shown when the shell unmounts (sign-out).
  useEffect(() => {
    const open = shown.current;
    return () => {
      for (const n of open.values()) n.close();
      open.clear();
    };
  }, []);

  useEffect(() => {
    if (!supported) return;
    const ids = new Set(pending.map((i) => i.id));
    for (const [id, n] of shown.current) {
      if (!ids.has(id)) {
        n.close();
        shown.current.delete(id);
      }
    }
    if (!hidden || Notification.permission !== "granted") return;
    for (const interaction of pending) {
      if (shown.current.has(interaction.id)) continue;
      const n = new Notification(`${interaction.agent} asks for your approval`, {
        body: firstLine(interaction.message),
        tag: interaction.id,
      });
      n.onclick = () => {
        window.focus();
        onOpenRef.current(interaction);
        n.close();
      };
      shown.current.set(interaction.id, n);
    }
  }, [supported, pending, hidden]);
}

/**
 * Persistent corner toasts for pending approvals whose conversation isn't on screen,
 * plus browser notifications while the tab is hidden. `visibleConversationId` is the
 * conversation the inline cards currently render for (`null` when the chat isn't shown).
 */
export function ApprovalToasts({
  visibleConversationId,
  onOpenConversation,
}: {
  visibleConversationId: string | null;
  onOpenConversation: (conversationId: string) => void;
}) {
  const approvals = useApprovals();
  const answer = useAnswerApproval();
  const hidden = useTabHidden();
  const pendingEntries = [...approvals.values()].filter((e) => e.interaction.state === "pending");
  const pending = pendingEntries.map((e) => e.interaction);
  const open = (i: Interaction) => {
    requestApprovalFocus(i.id); // the card takes focus once its conversation is on screen
    onOpenConversation(i.conversation_id);
  };
  useBrowserNotifications(pending, hidden, open);

  const offscreen = pendingEntries.filter((e) => e.interaction.conversation_id !== visibleConversationId);
  // After an answer removes the focused toast, focus moves to the next one, so a
  // keyboard or screen-reader user keeps their place.
  const listRef = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const offscreenIds = offscreen.map((e) => e.interaction.id).join(" ");
  useEffect(() => {
    if (!refocus.current) return;
    const active = document.activeElement;
    if (active && active !== document.body) return; // still on the toast, or moved on
    refocus.current = false;
    listRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [offscreenIds]);
  const answerHere = (id: string, decision: "accept" | "decline") => {
    askNotificationPermission();
    refocus.current = true;
    void answer(id, decision);
  };

  if (offscreen.length === 0) return null;
  return (
    <div ref={listRef} className="toast toast-end toast-bottom z-50" aria-live="polite">
      {offscreen.map(({ interaction, answering, error }) => {
        return (
          <div
            key={interaction.id}
            role="alert"
            className="w-80 space-y-2 rounded-xl border border-line-warning bg-base-200 p-3 text-sm shadow-overlay"
          >
            <p className="flex items-center gap-2 font-medium">
              <PauseCircle size={16} className="text-warning-ink" aria-hidden />
              {interaction.agent} asks for your approval
            </p>
            <p className="line-clamp-2 text-base-content">{firstLine(interaction.message)}</p>
            <p className="text-xs text-content-subtle">
              Auto-declines at {formatClock(interaction.expires_at)}
            </p>
            {error && <p className="text-xs text-error">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button subtle size="xs" label="Open conversation" onClick={() => open(interaction)} />
              <Button
                outline
                size="xs"
                label="Decline"
                disabled={answering}
                onClick={() => answerHere(interaction.id, "decline")}
              />
              <Button
                variant="primary"
                size="xs"
                label="Accept"
                disabled={answering}
                onClick={() => answerHere(interaction.id, "accept")}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
