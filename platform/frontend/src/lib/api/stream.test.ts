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

/* `eventStream` against a fake `EventSource`: one source for any number of subscribers, a
 * reopen only after `CLOSED`, and no callback of a stopped source reaching a subscriber. */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import { eventStream, type StreamHandlers, type StreamOpen } from "./stream.ts";

class FakeEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static all: FakeEventSource[] = [];
  readyState = FakeEventSource.CONNECTING;
  closed = false;
  listeners = new Map<string, Set<(ev: Event) => void>>();
  constructor(
    public url: string,
    public init?: EventSourceInit,
  ) {
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, fn: (ev: Event) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: (ev: Event) => void) {
    this.listeners.get(type)?.delete(fn);
  }
  close() {
    this.closed = true;
    this.readyState = FakeEventSource.CLOSED;
  }
  emit(type: string, data?: unknown) {
    const ev = (data === undefined ? { type } : { type, data: JSON.stringify(data) }) as unknown as Event;
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
}

const turnDone = { type: "turn_done", turn_id: "t1", response: { turn_id: "t1", status: "answer" } };

const unsubscribes: (() => void)[] = [];
const subscribe = (handlers: StreamHandlers) => {
  unsubscribes.push(eventStream.subscribe(handlers));
};

const only = () => {
  assert.equal(FakeEventSource.all.length, 1, "expected exactly one EventSource");
  return FakeEventSource.all[0];
};

beforeEach(() => {
  FakeEventSource.all = [];
  vi.stubGlobal("EventSource", FakeEventSource);
});
afterEach(() => {
  eventStream.stop();
  for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("two subscribers share one source and each gets the turn_done once", () => {
  const a: unknown[] = [];
  const b: unknown[] = [];
  // Each consumer (the chat store, the cache bridge) subscribes and starts the stream itself.
  subscribe({ onTurnDone: (e) => a.push(e) });
  eventStream.start();
  subscribe({ onTurnDone: (e) => b.push(e) });
  eventStream.start();
  only().emit("turn_done", turnDone);
  assert.deepEqual(a, [turnDone]);
  assert.deepEqual(b, [turnDone]);
  assert.equal(only().url, "/api/events");
});

test("start() while a source is live keeps the one source", () => {
  eventStream.start();
  eventStream.start();
  assert.equal(only().closed, false);
});

test("start() after a retrying error keeps the source; after CLOSED it opens a second", () => {
  const closedFlags: boolean[] = [];
  subscribe({ onError: ({ closed }) => closedFlags.push(closed) });
  eventStream.start();
  const first = only();

  first.emit("error");
  eventStream.start();
  assert.equal(FakeEventSource.all.length, 1, "a retrying source is still live");

  first.readyState = FakeEventSource.CLOSED;
  first.emit("error");
  eventStream.start();
  assert.deepEqual(closedFlags, [false, true]);
  assert.equal(FakeEventSource.all.length, 2, "a CLOSED source is replaced");
  assert.equal(FakeEventSource.all[1].closed, false);
});

test("after stop(), an open from the old source reaches nobody", () => {
  let opens = 0;
  subscribe({ onOpen: () => (opens += 1) });
  eventStream.start();
  const old = only();
  // Keep the old source's listeners: stop() removes them, a late dispatch still runs them.
  const oldOpen = [...(old.listeners.get("open") ?? [])];
  assert.equal(oldOpen.length, 1);

  eventStream.stop();
  assert.equal(old.closed, true);
  eventStream.start();
  for (const fn of oldOpen) fn({ type: "open" } as unknown as Event);
  assert.equal(opens, 0, "the stopped source's open was dropped");

  FakeEventSource.all[1].emit("open");
  assert.equal(opens, 1, "the new source still delivers");
});

test("an unsubscribed handler gets nothing", () => {
  const got: unknown[] = [];
  const unsubscribe = eventStream.subscribe({ onTurnDone: (e) => got.push(e) });
  eventStream.start();
  unsubscribe();
  only().emit("turn_done", turnDone);
  assert.deepEqual(got, []);
});

test("a throwing subscriber does not block the next one", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const got: unknown[] = [];
  subscribe({
    onTurnDone: () => {
      throw new Error("boom");
    },
  });
  subscribe({ onTurnDone: (e) => got.push(e) });
  eventStream.start();
  only().emit("turn_done", turnDone);
  assert.deepEqual(got, [turnDone]);
  assert.equal(error.mock.calls.length, 1);
});

test("suspend() closes the source; its release opens a new one that still delivers", () => {
  const got: unknown[] = [];
  subscribe({ onTurnDone: (e) => got.push(e) });
  eventStream.start();
  const first = only();

  const release = eventStream.suspend();
  assert.equal(first.closed, true);
  assert.equal(FakeEventSource.all.length, 1, "nothing opens while suspended");

  release();
  assert.equal(FakeEventSource.all.length, 2);
  const second = FakeEventSource.all[1];
  assert.equal(second.closed, false);
  second.emit("turn_done", turnDone);
  assert.deepEqual(got, [turnDone]);
});

test("two suspends reopen once, after the second release", () => {
  eventStream.start();
  const releaseA = eventStream.suspend();
  const releaseB = eventStream.suspend();
  releaseA();
  assert.equal(FakeEventSource.all.length, 1, "one suspension still holds the stream");
  releaseB();
  assert.equal(FakeEventSource.all.length, 2, "exactly one new source");
});

test("a release called twice does nothing the second time", () => {
  eventStream.start();
  const releaseA = eventStream.suspend();
  const releaseB = eventStream.suspend();
  releaseA();
  releaseA();
  assert.equal(FakeEventSource.all.length, 1, "the second call must not release B's hold");
  releaseB();
  assert.equal(FakeEventSource.all.length, 2);
});

test("start() while suspended does not open; the release then opens", () => {
  const release = eventStream.suspend();
  eventStream.start();
  assert.equal(FakeEventSource.all.length, 0);
  release();
  assert.equal(only().closed, false);
});

test("a release with no start() before it opens nothing", () => {
  const release = eventStream.suspend();
  release();
  assert.equal(FakeEventSource.all.length, 0);
});

test("stop() drops every suspension: the next start() opens and an old release does nothing", () => {
  eventStream.start();
  const stale = eventStream.suspend();
  eventStream.stop();
  stale();
  assert.equal(FakeEventSource.all.length, 1, "a release after stop() does not reopen");

  eventStream.start();
  assert.equal(FakeEventSource.all.length, 2, "start() opens though the old release never held");

  // The stale release must not have cancelled a later suspension either.
  const release = eventStream.suspend();
  eventStream.start();
  assert.equal(FakeEventSource.all.length, 2, "the new suspension still holds the stream");
  release();
  assert.equal(FakeEventSource.all.length, 3);
});

test("an event from the source closed by suspend() reaches nobody", () => {
  const got: unknown[] = [];
  subscribe({ onTurnDone: (e) => got.push(e) });
  eventStream.start();
  // Keep the old source's listeners: closing removes them, a late dispatch still runs them.
  const oldTurnDone = [...(only().listeners.get("turn_done") ?? [])];
  assert.equal(oldTurnDone.length, 1);
  const late = { type: "turn_done", data: JSON.stringify(turnDone) } as unknown as Event;

  const release = eventStream.suspend();
  for (const fn of oldTurnDone) fn(late);
  release();
  for (const fn of oldTurnDone) fn(late);
  assert.deepEqual(got, [], "the suspended source's turn_done was dropped");
});

test("a CLOSED error from a replaced source neither reaches subscribers nor marks the live one dead", () => {
  const closedFlags: boolean[] = [];
  subscribe({ onError: ({ closed }) => closedFlags.push(closed) });
  eventStream.start();
  const old = only();
  // Keep the old source's listener: closing removes it, a late dispatch still runs it.
  const oldError = [...(old.listeners.get("error") ?? [])];
  assert.equal(oldError.length, 1);

  eventStream.suspend()();
  assert.equal(FakeEventSource.all.length, 2);
  assert.equal(old.readyState, FakeEventSource.CLOSED);
  for (const fn of oldError) fn({ type: "error" } as unknown as Event);

  assert.deepEqual(closedFlags, [], "the stale error was dropped");
  eventStream.start();
  assert.equal(FakeEventSource.all.length, 2, "the live source still counts as live");
});

// Review TECH-2: `onOpen` says whether the stream dropped since the last open it delivered.
const recordOpens = () => {
  const opens: StreamOpen[] = [];
  subscribe({ onOpen: (open) => opens.push(open) });
  return opens;
};
const afterDrops = (opens: StreamOpen[]) => opens.map((open) => open.afterDrop);

test("the first open after start() reports afterDrop false", () => {
  const opens = recordOpens();
  eventStream.start();
  only().emit("open");
  assert.deepEqual(afterDrops(opens), [false]);
});

test("a reopen after an unplanned drop reports afterDrop true, once", () => {
  const opens = recordOpens();
  eventStream.start();
  const first = only();
  first.emit("open");

  // EventSource's own reconnect after a transient error.
  first.emit("error");
  first.emit("open");
  assert.deepEqual(afterDrops(opens), [false, true]);

  // The open cleared the drop: a planned reopen after it reports none.
  eventStream.suspend()();
  FakeEventSource.all[1].emit("open");
  assert.deepEqual(afterDrops(opens), [false, true, false]);

  // A CLOSED source that start() replaces.
  const second = FakeEventSource.all[1];
  second.readyState = FakeEventSource.CLOSED;
  second.emit("error");
  eventStream.start();
  assert.equal(FakeEventSource.all.length, 3);
  FakeEventSource.all[2].emit("open");
  assert.deepEqual(afterDrops(opens), [false, true, false, true]);
});

test("the reopen after a suspend() release reports afterDrop false", () => {
  const opens = recordOpens();
  eventStream.start();
  only().emit("open");
  eventStream.suspend()();
  assert.equal(FakeEventSource.all.length, 2);
  FakeEventSource.all[1].emit("open");
  assert.deepEqual(afterDrops(opens), [false, false]);
});

test("a drop before a suspend still reports afterDrop true when released", () => {
  const opens = recordOpens();
  eventStream.start();
  only().emit("open");
  only().emit("error");
  eventStream.suspend()();
  assert.equal(FakeEventSource.all.length, 2);
  FakeEventSource.all[1].emit("open");
  assert.deepEqual(afterDrops(opens), [false, true]);
});

test("stop() clears a pending drop: the next session's first open reports false", () => {
  const opens = recordOpens();
  eventStream.start();
  only().emit("open");
  only().emit("error");
  eventStream.stop();
  eventStream.start();
  assert.equal(FakeEventSource.all.length, 2);
  FakeEventSource.all[1].emit("open");
  assert.deepEqual(afterDrops(opens), [false, false]);
});

test("an error from an old source does not mark the new one dropped", () => {
  const opens = recordOpens();
  eventStream.start();
  const old = only();
  // Keep the old source's listener: closing removes it, a late dispatch still runs it.
  const oldError = [...(old.listeners.get("error") ?? [])];
  assert.equal(oldError.length, 1);

  eventStream.suspend()();
  assert.equal(FakeEventSource.all.length, 2);
  for (const fn of oldError) fn({ type: "error" } as unknown as Event);
  FakeEventSource.all[1].emit("open");
  assert.deepEqual(afterDrops(opens), [false]);
});

describe("bridge_refetch_on_reopen", () => {
  // `first` tells the bridge an open it must not refetch on: the queries have just loaded.
  test("first is true on the first open after start(), and again after stop() then start()", () => {
    const opens = recordOpens();
    eventStream.start();
    only().emit("open");
    assert.deepEqual(opens, [{ first: true, afterDrop: false }]);

    eventStream.stop();
    eventStream.start();
    assert.equal(FakeEventSource.all.length, 2);
    FakeEventSource.all[1].emit("open");
    assert.deepEqual(opens.at(-1), { first: true, afterDrop: false });
  });

  test("a suspension released before the first open leaves that open first", () => {
    // Bootstrap holds the stream while the session binds, so the shell's first open comes after a release.
    const opens = recordOpens();
    const release = eventStream.suspend();
    eventStream.start();
    release();
    only().emit("open");
    assert.deepEqual(opens, [{ first: true, afterDrop: false }]);
  });

  test("first is false on the reopen after a suspend() release and on the reopen after a drop", () => {
    const opens = recordOpens();
    eventStream.start();
    only().emit("open");

    eventStream.suspend()();
    assert.equal(FakeEventSource.all.length, 2);
    FakeEventSource.all[1].emit("open");
    assert.deepEqual(opens.at(-1), { first: false, afterDrop: false });

    FakeEventSource.all[1].emit("error");
    FakeEventSource.all[1].emit("open");
    assert.deepEqual(opens, [
      { first: true, afterDrop: false },
      { first: false, afterDrop: false },
      { first: false, afterDrop: true },
    ]);
  });
});
