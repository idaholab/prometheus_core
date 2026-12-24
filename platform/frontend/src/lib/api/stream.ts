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
 * The one app-level `GET /api/events` stream, fanned out to typed subscribers.
 *
 * The stream is per session, so it opens once per sign-in. One part of it is
 * bound to a conversation: the backend relays background-task events
 * (`task_progress`, `task_done`) only for the conversation the session had when
 * the stream connected (`backend/app/services/events.py`), and it keeps that relay
 * while any stream of the session is still connected (`backend/app/routers/events.py`).
 * So the chat store holds `suspend()` while a rebind to another conversation is out:
 * the stream closes before the request and reopens after it answers, with the
 * subscribers kept. `openEventStream` (`events.ts`) stays the transport; this module
 * calls it with one set of handlers that deliver each callback to every subscriber.
 *
 * `onOpen` tells a subscriber what kind of open it is. `first` is true for the first
 * open delivered after `start()` (again after `stop()` then `start()`), and false for
 * every later one. `afterDrop` is true when the stream dropped since the last open it
 * delivered: an error of the source (even one `EventSource` recovers from by itself),
 * or a source that reached `CLOSED` and that `start()` reopens. Events sent while it
 * was down are lost, and a suspension in between does not bring them back. It is false
 * for the first open after `start()` and for a reopen after a `suspend()` with no drop
 * in between. Events sent while a suspension held the stream closed are lost too: an
 * open that is neither `first` nor `afterDrop` is such a reopen.
 */

import { openEventStream, type EventStreamHandlers } from "./events";

/** What `onOpen` receives: whether this is the first open since `start()`, and whether
 * the stream dropped since the last open. */
export interface StreamOpen {
  /** The first open delivered since `start()` (and since the last `stop()`). */
  first: boolean;
  /** The stream dropped since the last open it delivered, so events may have been lost. */
  afterDrop: boolean;
}

export type StreamHandlers = Partial<Omit<EventStreamHandlers, "onOpen">> & {
  onOpen?: (open: StreamOpen) => void;
};

type HandlerArgs<K extends keyof StreamHandlers> = Parameters<NonNullable<StreamHandlers[K]>>;

const subscribers = new Set<StreamHandlers>();
let closeSource: (() => void) | null = null;
/** The last source reported `readyState === CLOSED`; it never retries on its own. */
let sourceClosed = false;
/** Bumped on every close and reopen, so callbacks of an old source are dropped. */
let generation = 0;
/** `start()` was called since the last `stop()`: the stream should be open once no suspension holds it. */
let wanted = false;
/** How many `suspend()` releases are outstanding; the stream stays closed while any is. */
let suspensions = 0;
/** Bumped by `stop()`, which drops every suspension: a release from before it does nothing. */
let suspensionEpoch = 0;
/** A source reported an error since the last delivered open. A suspension keeps it, so the
 * reopen after it still reports the drop; `stop()` clears it. */
let dropped = false;
/** An open was delivered since the last `stop()`, so the next one is not the first. */
let opened = false;

function deliver<K extends keyof StreamHandlers>(gen: number, key: K, ...args: HandlerArgs<K>): void {
  if (gen !== generation) return;
  for (const subscriber of [...subscribers]) {
    const handler = subscriber[key] as ((...a: HandlerArgs<K>) => void) | undefined;
    try {
      handler?.(...args);
    } catch (err) {
      // One failing subscriber must not starve the others of the event.
      console.error(`[eventStream] ${key} subscriber failed:`, err);
    }
  }
}

function open(): void {
  const gen = ++generation;
  sourceClosed = false;
  closeSource = openEventStream({
    onStatus: (e) => deliver(gen, "onStatus", e),
    onTaskProgress: (e) => deliver(gen, "onTaskProgress", e),
    onTaskDone: (e) => deliver(gen, "onTaskDone", e),
    onApprovalRequested: (e) => deliver(gen, "onApprovalRequested", e),
    onApprovalResolved: (e) => deliver(gen, "onApprovalResolved", e),
    onTurnDone: (e) => deliver(gen, "onTurnDone", e),
    onOpen: () => {
      if (gen !== generation) return;
      const first = !opened;
      const afterDrop = dropped;
      opened = true;
      dropped = false;
      deliver(gen, "onOpen", { first, afterDrop });
    },
    onError: (info) => {
      if (gen === generation) {
        sourceClosed = info.closed;
        // A `CLOSED` source is reopened by `start()`, so this also covers that reopen.
        dropped = true;
      }
      deliver(gen, "onError", info);
    },
  });
}

function close(): void {
  generation++;
  closeSource?.();
  closeSource = null;
  sourceClosed = false;
}

/** Open a source if the stream is wanted, nothing suspends it, and none is live. */
function openIfWanted(): void {
  if (!wanted || suspensions > 0 || (closeSource && !sourceClosed)) return;
  closeSource?.();
  open();
}

export const eventStream = {
  /** Open the stream. A no-op while a live source exists; reopens one that reached `CLOSED`.
   * While a suspension holds the stream, it opens when the last one is released. */
  start(): void {
    wanted = true;
    openIfWanted();
  },

  /** Close the stream until the returned release is called, keeping every subscriber.
   * Suspensions nest: the stream reopens (if `start()` wants it) once the last one is
   * released, so overlapping holders close it once and reopen it once. The release acts
   * once; later calls do nothing. */
  suspend(): () => void {
    suspensions++;
    close();
    const epoch = suspensionEpoch;
    let released = false;
    return () => {
      if (released || epoch !== suspensionEpoch) return;
      released = true;
      suspensions--;
      openIfWanted();
    };
  },

  /** Close the stream and keep it closed until the next `start()`. It also drops every
   * suspension, so a request of the ended session that answers late (or never) cannot hold
   * the next session's stream closed. Later callbacks of the closed source reach no subscriber. */
  stop(): void {
    wanted = false;
    suspensions = 0;
    suspensionEpoch++;
    dropped = false;
    opened = false;
    close();
  },

  /** Receive every callback of the current and any later source. Returns the unsubscribe. */
  subscribe(handlers: StreamHandlers): () => void {
    subscribers.add(handlers);
    return () => {
      subscribers.delete(handlers);
    };
  },
};
