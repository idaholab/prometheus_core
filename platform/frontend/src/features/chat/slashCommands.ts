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

/** The pure logic of the chat composer's slash command menu (SlashCommandMenu). */

import type { SlashCommand } from "@/lib/api/types";

/**
 * The name typed after `/` while the input is one token that starts with `/`,
 * e.g. "He" for "/He" and "" for "/". Null once the input holds a space or a
 * newline, or does not start with `/`, so the menu closes while the user types
 * arguments.
 */
export function slashQuery(input: string): string | null {
  if (!input.startsWith("/") || /\s/.test(input)) return null;
  return input.slice(1);
}

/** The commands whose name starts with `query`, ignoring case, in list order. */
export function filterCommands(commands: SlashCommand[], query: string): SlashCommand[] {
  const prefix = query.toLowerCase();
  return commands.filter((command) => command.name.toLowerCase().startsWith(prefix));
}

/** The input text that picking `command` leaves, e.g. "/help ". */
export function completion(command: Pick<SlashCommand, "name">): string {
  return `/${command.name} `;
}

/** The `id` of a command's option in the menu `menuId`, for `aria-activedescendant`. */
export function slashOptionId(menuId: string, command: Pick<SlashCommand, "name">): string {
  return `${menuId}-option-${command.name}`;
}

export type SlashMenuAction = { type: "move"; index: number } | { type: "complete" } | { type: "close" };

/**
 * What a key does while the menu is open, with `count` options and the one at
 * `activeIndex` active: ArrowDown and ArrowUp move (wrapping), Tab and Enter
 * complete the active option, Escape closes the menu. Null for any other key,
 * and for every key but Escape when there is no option, so the caller leaves
 * the key to the composer (Enter sends). The caller keeps Shift+Enter and IME
 * composition out of this map, as the composer handles them today.
 */
export function slashMenuAction(key: string, activeIndex: number, count: number): SlashMenuAction | null {
  if (key === "Escape") return { type: "close" };
  if (count === 0) return null;
  switch (key) {
    case "ArrowDown":
      return { type: "move", index: (activeIndex + 1) % count };
    case "ArrowUp":
      return { type: "move", index: (activeIndex - 1 + count) % count };
    case "Tab":
    case "Enter":
      return { type: "complete" };
    default:
      return null;
  }
}
