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

/* Where keyboard focus goes after "Open conversation" (on a toast or a browser
 * notification): to that request's card, once it is on screen. The card may already be
 * mounted (Home is only hidden on other pages) or mount later (the conversation still
 * loads), so the request waits until the card takes it. */
import { useEffect, useSyncExternalStore, type RefObject } from "react";

let wanted: string | null = null;
const listeners = new Set<() => void>();

function set(id: string | null): void {
  wanted = id;
  for (const l of listeners) l();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Focus request `id`'s card when it is next on screen. */
export function requestApprovalFocus(id: string): void {
  set(id);
}

/** Focus `target` when request `id`'s card is asked for. */
export function useApprovalFocusTarget(id: string, target: RefObject<HTMLElement | null>): void {
  const want = useSyncExternalStore(subscribe, () => wanted === id);
  // No deps: while asked for, try after every render. A card that is mounted but
  // hidden (another page is showing) can't take focus; the navigation to Home
  // re-renders it, and the next try succeeds.
  useEffect(() => {
    if (!want || !target.current) return;
    target.current.focus();
    if (document.activeElement === target.current) set(null);
  });
}
