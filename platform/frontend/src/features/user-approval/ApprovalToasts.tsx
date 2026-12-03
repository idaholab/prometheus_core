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
import { useAnswerApproval, useApprovals } from "./store";

function useTabHidden(): boolean {
  const [hidden, setHidden] = useState(() => document.visibilityState === "hidden");
  useEffect(() => {
    const onChange = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return hidden;
}

function firstLine(markdown: string): string {
  const line = markdown.split("\n").find((l) => l.trim()) ?? "";
  return line.replace(/[*_`#>]/g, "").trim();
}

/** Browser notifications for pending requests while the tab is hidden. Permission is
 * asked the first time a request arrives while the tab is visible, never on load. */
function useBrowserNotifications(pending: Interaction[], hidden: boolean, onOpen: (i: Interaction) => void) {
  const shown = useRef(new Map<string, Notification>());
  const asked = useRef(false);
  const supported = typeof window !== "undefined" && "Notification" in window;

  useEffect(() => {
    if (!supported || hidden || asked.current || pending.length === 0) return;
    if (Notification.permission === "default") {
      asked.current = true;
      void Notification.requestPermission();
    }
  }, [supported, hidden, pending.length]);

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
        onOpen(interaction);
        n.close();
      };
      shown.current.set(interaction.id, n);
    }
  }, [supported, pending, hidden, onOpen]);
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
  const open = (i: Interaction) => onOpenConversation(i.conversation_id);
  useBrowserNotifications(pending, hidden, open);

  const offscreen = pendingEntries.filter((e) => e.interaction.conversation_id !== visibleConversationId);
  if (offscreen.length === 0) return null;
  return (
    <div className="toast toast-end toast-bottom z-50" aria-live="polite">
      {offscreen.map(({ interaction, answering }) => {
        return (
          <div
            key={interaction.id}
            role="alert"
            className="w-80 space-y-2 rounded-xl border border-warning/50 bg-base-200 p-3 text-sm shadow-lg"
          >
            <p className="flex items-center gap-2 font-medium">
              <PauseCircle size={16} className="text-warning" aria-hidden />
              {interaction.agent} asks for your approval
            </p>
            <p className="line-clamp-2 text-base-content/80">{firstLine(interaction.message)}</p>
            <p className="text-xs text-base-content/60">
              Auto-declines at {formatClock(interaction.expires_at)}
            </p>
            <div className="flex justify-end gap-2">
              <Button subtle size="xs" label="Open conversation" onClick={() => open(interaction)} />
              <Button
                outline
                size="xs"
                label="Decline"
                disabled={answering}
                onClick={() => void answer(interaction.id, "decline")}
              />
              <Button
                variant="primary"
                size="xs"
                label="Accept"
                disabled={answering}
                onClick={() => void answer(interaction.id, "accept")}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
