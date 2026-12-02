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

import { useEffect, useRef } from "react";
import type { SlashCommand } from "@/lib/api/types";
import { slashOptionId } from "./slashCommands";

/** Where the command list stands: still fetching, failed, or fetched. */
export type SlashMenuState = "loading" | "unavailable" | "ready";

interface SlashCommandMenuProps {
  /** The listbox's `id`, for the textarea's `aria-controls`; options derive theirs from it. */
  id: string;
  state: SlashMenuState;
  /** The commands that match the typed name, already filtered; empty shows the no-match text. */
  commands: SlashCommand[];
  /** The index in `commands` of the active option. */
  activeIndex: number;
  /** Called on a mouse press on an option; the textarea keeps focus. */
  onSelect: (command: SlashCommand) => void;
}

/**
 * The slash command list above the chat composer. A controlled listbox: the
 * composer owns the open state, the filtered list and the active option, keeps
 * focus in the textarea and points at the active option with
 * `aria-activedescendant` (`slashOptionId`). Keys are mapped by
 * `slashMenuAction`.
 */
export function SlashCommandMenu({ id, state, commands, activeIndex, onSelect }: SlashCommandMenuProps) {
  const activeRef = useRef<HTMLDivElement>(null);

  // Keep the active option in view when the arrow keys move past the list's edge
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, commands.length]);

  const status =
    state === "loading"
      ? "Loading commands…"
      : state === "unavailable"
        ? "Commands are unavailable. Type / again to retry, or press Enter to send."
        : commands.length === 0
          ? "No matching commands."
          : null;

  // The status text sits beside the listbox, which holds options only, so a
  // screen reader announces it; the listbox stays in the DOM, empty when there
  // is no option, so the textarea's aria-controls always points at it
  return (
    <div className="menu-panel absolute bottom-full left-0 z-20 mb-2 max-h-72 w-full overflow-y-auto p-1">
      <p role="status" aria-live="polite" className="px-3 py-1.5 text-sm text-base-content/60 empty:hidden">
        {status}
      </p>
      <ul
        id={id}
        role="listbox"
        aria-label="Slash commands"
        aria-busy={state === "loading" || undefined}
        className="menu w-full flex-nowrap p-0"
      >
        {status === null &&
          commands.map((command, i) => {
            const active = i === activeIndex;
            return (
              <li key={command.name} role="none">
                <div
                  ref={active ? activeRef : undefined}
                  id={slashOptionId(id, command)}
                  role="option"
                  aria-selected={active}
                  // Keep focus in the textarea, which still owns the keys; only
                  // the main button picks an option
                  onMouseDown={(event) => {
                    event.preventDefault();
                    if (event.button === 0) onSelect(command);
                  }}
                  className={`flex flex-col items-start gap-0 ${active ? "bg-base-300" : ""}`}
                >
                  <span className="font-mono text-sm">{command.usage}</span>
                  <span className="text-xs text-base-content/60">{command.description}</span>
                </div>
              </li>
            );
          })}
      </ul>
    </div>
  );
}
