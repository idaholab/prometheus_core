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
 * The bridge from the event stream (`stream.ts`) to RTK Query's cache.
 *
 * Each feature API registers its rules under its own key when its module loads:
 * an event type, and the tags it invalidates or a cache update it makes. It also
 * registers the tags that the stream keeps fresh. The stream does not replay what
 * was sent while it was down, so a reconnect after a drop invalidates all of those
 * tags. The first open after `start()` and a reopen after a rebind's `suspend()` do
 * not: the queries have just loaded, and the rebind invalidates what it changes.
 * A second registration under the same key (a hot reload, a test) replaces that
 * key's rules and tags. This module knows no feature.
 */
import type { TagDescription, TagTypesFromApi } from "@reduxjs/toolkit/query/react";
import { baseApi } from "./baseApi";
import type { AppStore } from "./store";
import type { eventStream } from "./stream";
import type { ServerEvent } from "./types";

type Tags = TagDescription<TagTypesFromApi<typeof baseApi>>[];
type AppDispatch = AppStore["dispatch"];
type EventOf<K extends ServerEvent["type"]> = Extract<ServerEvent, { type: K }>;

type RuleFor<K extends ServerEvent["type"]> = {
  on: K;
  /** The tags to invalidate, or a function of the event that returns them. */
  invalidate?: Tags | ((e: EventOf<K>) => Tags);
  /** A direct cache write, such as `updateQueryData`, made with the event. */
  update?: (e: EventOf<K>, dispatch: AppDispatch) => void;
};

/** What one event type does to the cache. */
export type StreamRule = { [K in ServerEvent["type"]]: RuleFor<K> }[ServerEvent["type"]];

/** Each key's rules and reconnect tags, in the order the keys were first registered. */
const registry = new Map<string, { rules: StreamRule[]; staleOnReconnect: Tags }>();

/**
 * Set the rules of `key`, and the tags to refetch when the stream reconnects after a drop.
 * A call with a key already registered replaces what that key registered before.
 */
export function registerStreamRules(key: string, rules: StreamRule[], staleOnReconnect: Tags): void {
  registry.set(key, { rules, staleOnReconnect });
}

function runRules(dispatch: AppDispatch, e: ServerEvent): void {
  for (const rule of [...registry.values()].flatMap((entry) => entry.rules)) {
    if (rule.on !== e.type) continue;
    // `rule.on === e.type`, so the rule takes this event; TypeScript cannot relate the two unions.
    const { invalidate, update } = rule as RuleFor<ServerEvent["type"]>;
    const tags = typeof invalidate === "function" ? invalidate(e) : invalidate;
    if (tags) dispatch(baseApi.util.invalidateTags(tags));
    update?.(e, dispatch);
  }
}

/**
 * Subscribe `store` to `stream`: run the registered rules for each event, and
 * invalidate every reconnect tag on an open that follows a drop (`afterDrop`).
 * It only subscribes, so it stays idle until the stream starts. Returns the unsubscribe.
 */
export function bridgeStreamToCache(
  store: AppStore,
  stream: Pick<typeof eventStream, "subscribe">,
): () => void {
  const run = (e: ServerEvent) => runRules(store.dispatch, e);
  return stream.subscribe({
    onStatus: run,
    onTaskProgress: run,
    onTaskDone: run,
    onApprovalRequested: run,
    onApprovalResolved: run,
    onTurnDone: run,
    onOpen: ({ afterDrop }) => {
      if (!afterDrop) return;
      store.dispatch(
        baseApi.util.invalidateTags([...registry.values()].flatMap((entry) => entry.staleOnReconnect)),
      );
    },
  });
}
