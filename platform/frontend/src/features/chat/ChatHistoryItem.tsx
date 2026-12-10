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
 * One row in the sidebar's chat-history list: the conversation's title (click
 * to resume it) plus a relative date, which swaps to a three-dot
 * rename/delete menu on hover/focus so the row stays uncluttered.
 *
 * No shared dropdown/menu primitive exists yet in this app — daisyui's
 * `dropdown`/`menu` classes are already loaded (see `index.css`), so this is
 * the lowest-friction idiomatic choice here.
 *
 * Rename and delete change the cached list at once (`chatApi.ts`), so the row
 * shows the new title, or drops out, before the server answers. Each row keeps its
 * mutation state under a `rename:<id>` and `delete:<id>` key, so a row that comes
 * back after a failed request still shows the error.
 */

import { useRef, useState } from "react";
import { MoreVertical, Trash2, Pencil, Loader2 } from "lucide-react";
import type { ConversationSummary } from "@/lib/api/types";
import { useDeleteConversationMutation, useRenameConversationMutation } from "./chatApi";

interface Props {
  conversation: ConversationSummary;
  active: boolean;
  onSelect: () => void;
  /** Called as the delete starts, when the cache drops the row. */
  onDeleted: () => void;
  /** Called when the delete fails and the cache puts the row back. */
  onDeleteFailed: () => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** "Today" / "Yesterday" / "Oct 24" / "Oct 24, 2024" from an ISO timestamp. */
function relativeDay(timestamp: string): string {
  if (!timestamp) return "";
  const then = new Date(timestamp);
  if (Number.isNaN(then.getTime())) return "";
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const now = new Date();
  const days = Math.round((startOfDay(now) - startOfDay(then)) / DAY_MS);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return then.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(then.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

export function ChatHistoryItem({ conversation, active, onSelect, onDeleted, onDeleteFailed }: Props) {
  const id = conversation.conversation_id;
  const [renaming, setRenaming] = useState(false);
  const label = conversation.title || conversation.query || "Untitled chat";
  // Holds the rename input only; the row itself renders `label` from props.
  const [title, setTitle] = useState(label);
  const [rename, renameState] = useRenameConversationMutation({ fixedCacheKey: `rename:${id}` });
  const [remove, removeState] = useDeleteConversationMutation({ fixedCacheKey: `delete:${id}` });
  const busy = renameState.isLoading || removeState.isLoading;
  // Each action clears the other's state, so at most one error shows. A failed
  // request's error is an `ApiQueryError` carrying the backend's message.
  const error = renameState.isError
    ? renameState.error?.message || "Failed to rename."
    : removeState.isError
      ? removeState.error?.message || "Failed to delete."
      : null;
  const detailsRef = useRef<HTMLDetailsElement>(null);

  const closeMenu = () => detailsRef.current?.removeAttribute("open");

  async function submitRename(): Promise<void> {
    const next = title.trim();
    setRenaming(false);
    if (!next || next === label) {
      setTitle(label);
      return;
    }
    removeState.reset();
    try {
      await rename({ id, title: next }).unwrap();
      // Only a failure needs to outlive the row; drop the stored result.
      renameState.reset();
    } catch {
      // The cache puts the old title back; the row shows the error from `renameState`.
    }
  }

  async function handleDelete(): Promise<void> {
    closeMenu();
    renameState.reset();
    onDeleted();
    try {
      await remove(id).unwrap();
      removeState.reset();
    } catch {
      // The cache puts the row back; it shows the error from `removeState`.
      onDeleteFailed();
    }
  }

  if (renaming) {
    return (
      <div className="px-1">
        <input
          className="input input-xs input-bordered w-full"
          value={title}
          autoFocus
          disabled={busy}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submitRename();
            if (e.key === "Escape") {
              setRenaming(false);
              setTitle(label);
            }
          }}
          onBlur={() => void submitRename()}
        />
        {error && (
          <p role="alert" className="text-error text-xs px-1 pt-0.5">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <>
      <div
        className={`group flex items-center rounded-md border py-1.5 pl-3 pr-2 ${
          active ? "border-primary bg-primary/15" : "border-transparent hover:bg-base-300"
        }`}
      >
        <button
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          onClick={onSelect}
          disabled={busy}
          title={conversation.pending ? `${label} (response in progress)` : label}
        >
          <span
            className={`truncate text-[13px] ${
              active ? "font-semibold text-base-content" : "text-base-content/80"
            }`}
          >
            {label}
          </span>
          {conversation.pending && (
            <Loader2
              size={12}
              className="shrink-0 animate-spin text-primary"
              aria-label="Response in progress"
            />
          )}
        </button>

        {/* Date by default; the options menu takes its place on hover/focus. The
            slot has a fixed height (h-4) so the swap never changes the row's
            height; the taller menu button overflows it but stays inside the
            row's padding. */}
        <div className="flex h-4 shrink-0 items-center">
          <span className="pl-2 text-[11px] text-base-content/50 group-hover:hidden group-focus-within:hidden">
            {relativeDay(conversation.timestamp)}
          </span>
          <details
            ref={detailsRef}
            className="dropdown dropdown-end hidden group-hover:block group-focus-within:block"
          >
            <summary className="btn btn-ghost btn-xs btn-square" aria-label="Chat options">
              <MoreVertical size={14} />
            </summary>
            <ul className="dropdown-content menu menu-sm menu-panel z-10 w-32">
              <li>
                <button
                  onClick={() => {
                    closeMenu();
                    setTitle(label);
                    setRenaming(true);
                  }}
                >
                  <Pencil size={13} /> Rename
                </button>
              </li>
              <li>
                <button className="text-error" onClick={() => void handleDelete()}>
                  <Trash2 size={13} /> Delete
                </button>
              </li>
            </ul>
          </details>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-error text-xs px-3">
          {error}
        </p>
      )}
    </>
  );
}
