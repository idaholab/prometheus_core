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

import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vitest";
import { eventStream } from "@/lib/api/stream";
import type { Interaction } from "@/lib/api/types";
import { approvalStore } from "./store.ts";

const api = vi.hoisted(() => ({
  listPendingInteractions: vi.fn(),
  answerInteraction: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api }));

/** The `EventSource` behind the real `eventStream`, as in `lib/api/stream.test.ts`. */
class FakeEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static all: FakeEventSource[] = [];
  readyState = FakeEventSource.CONNECTING;
  listeners = new Map<string, Set<(ev: Event) => void>>();
  constructor(public url: string) {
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
    this.readyState = FakeEventSource.CLOSED;
  }
  emit(type: string, data?: unknown) {
    const ev = (data === undefined ? { type } : { type, data: JSON.stringify(data) }) as unknown as Event;
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
}

const stream = () => {
  assert.equal(FakeEventSource.all.length, 1, "expected exactly one EventSource");
  return FakeEventSource.all[0];
};

beforeEach(() => {
  FakeEventSource.all = [];
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  approvalStore.disconnect();
  eventStream.stop();
  vi.unstubAllGlobals();
  approvalStore.clear();
  vi.resetAllMocks();
});

function record(overrides: Partial<Interaction> = {}): Interaction {
  return {
    id: "ia_1",
    kind: "approval",
    conversation_id: "c-1",
    task_id: "t-1",
    agent: "thermal-agent",
    skill: "run",
    message: "Delete?",
    state: "pending",
    created_at: "2026-11-17T12:00:00Z",
    expires_at: "2026-11-17T12:15:00Z",
    ...overrides,
  };
}

test("approval_requested adds a pending entry", () => {
  approvalStore.onRequested({ type: "approval_requested", interaction: record() });
  assert.equal(approvalStore.get("ia_1")?.interaction.state, "pending");
});

test("approval_resolved updates the entry; a late re-send cannot reopen it", () => {
  approvalStore.onRequested({ type: "approval_requested", interaction: record() });
  approvalStore.onResolved({
    type: "approval_resolved",
    interaction_id: "ia_1",
    state: "expired",
    resolved_by: "timeout",
  });
  approvalStore.onRequested({ type: "approval_requested", interaction: record() });
  const entry = approvalStore.get("ia_1");
  assert.equal(entry?.interaction.state, "expired");
  assert.equal(entry?.interaction.resolved_by, "timeout");
});

test("resolved events for unknown ids are ignored", () => {
  approvalStore.onResolved({
    type: "approval_resolved",
    interaction_id: "nope",
    state: "accepted",
    resolved_by: "user",
  });
  assert.equal(approvalStore.get("nope"), undefined);
});

test("answer posts once and stores the returned record", async () => {
  approvalStore.onRequested({ type: "approval_requested", interaction: record() });
  let release: (r: Interaction) => void = () => {};
  api.answerInteraction.mockReturnValue(new Promise((r) => (release = r)));

  const first = approvalStore.answer("ia_1", "accept");
  assert.equal(approvalStore.get("ia_1")?.answering, true);
  await approvalStore.answer("ia_1", "decline"); // ignored while in flight
  release(record({ state: "accepted", resolved_by: "user" }));
  await first;

  assert.equal(api.answerInteraction.mock.calls.length, 1);
  assert.deepEqual(api.answerInteraction.mock.calls[0], ["ia_1", "accept"]);
  const entry = approvalStore.get("ia_1");
  assert.equal(entry?.interaction.state, "accepted");
  assert.equal(entry?.answering, false);
});

test("a 409 body (already declined elsewhere) is shown as the outcome", async () => {
  approvalStore.onRequested({ type: "approval_requested", interaction: record() });
  api.answerInteraction.mockResolvedValue(record({ state: "declined", resolved_by: "user" }));
  await approvalStore.answer("ia_1", "accept");
  assert.equal(approvalStore.get("ia_1")?.interaction.state, "declined");
});

test("a failed POST keeps the request pending with an error", async () => {
  approvalStore.onRequested({ type: "approval_requested", interaction: record() });
  api.answerInteraction.mockRejectedValue(new Error("network down"));
  await approvalStore.answer("ia_1", "accept");
  const entry = approvalStore.get("ia_1");
  assert.equal(entry?.interaction.state, "pending");
  assert.equal(entry?.error, "network down");
});

test("a failed POST that isn't an Error shows a generic message", async () => {
  approvalStore.onRequested({ type: "approval_requested", interaction: record() });
  api.answerInteraction.mockRejectedValue("boom");
  await approvalStore.answer("ia_1", "accept");
  assert.equal(approvalStore.get("ia_1")?.error, "Could not send your answer.");
});

test("a resolution that lands while the POST is in flight is kept on failure", async () => {
  approvalStore.onRequested({ type: "approval_requested", interaction: record() });
  let fail: (e: Error) => void = () => {};
  api.answerInteraction.mockReturnValue(new Promise((_, reject) => (fail = reject)));
  const answering = approvalStore.answer("ia_1", "accept");
  approvalStore.onResolved({
    type: "approval_resolved",
    interaction_id: "ia_1",
    state: "expired",
    resolved_by: "timeout",
  });
  fail(new Error("network down"));
  await answering;
  const entry = approvalStore.get("ia_1");
  assert.equal(entry?.interaction.state, "expired");
  assert.equal(entry?.interaction.resolved_by, "timeout");
});

test("an answer that settles after clear() (sign-out) writes nothing back", async () => {
  approvalStore.onRequested({ type: "approval_requested", interaction: record() });
  let fail: (e: Error) => void = () => {};
  api.answerInteraction.mockReturnValue(new Promise((_, reject) => (fail = reject)));
  const failing = approvalStore.answer("ia_1", "accept");
  approvalStore.clear();
  fail(new Error("network down"));
  await failing;
  assert.equal(approvalStore.get("ia_1"), undefined);

  approvalStore.onRequested({ type: "approval_requested", interaction: record() });
  let ok: (r: Interaction) => void = () => {};
  api.answerInteraction.mockReturnValue(new Promise((r) => (ok = r)));
  const succeeding = approvalStore.answer("ia_1", "accept");
  approvalStore.clear();
  ok(record({ state: "accepted", resolved_by: "user" }));
  await succeeding;
  assert.equal(approvalStore.get("ia_1"), undefined);
});

test("a re-sent pending request keeps an answer in flight", () => {
  approvalStore.onRequested({ type: "approval_requested", interaction: record() });
  api.answerInteraction.mockReturnValue(new Promise(() => {}));
  void approvalStore.answer("ia_1", "accept");
  approvalStore.onRequested({ type: "approval_requested", interaction: record() });
  assert.equal(approvalStore.get("ia_1")?.answering, true);
});

test("a resolved record keeps its own resolved_at", () => {
  approvalStore.onRequested({
    type: "approval_requested",
    interaction: record({ state: "accepted", resolved_at: "2026-11-17T12:05:00Z" }),
  });
  approvalStore.onResolved({
    type: "approval_resolved",
    interaction_id: "ia_1",
    state: "accepted",
    resolved_by: "user",
  });
  assert.equal(approvalStore.get("ia_1")?.interaction.resolved_at, "2026-11-17T12:05:00Z");
});

test("reloadPending merges the server list and swallows failures", async () => {
  api.listPendingInteractions.mockResolvedValue([record(), record({ id: "ia_2" })]);
  await approvalStore.reloadPending();
  assert.ok(approvalStore.get("ia_2"));

  api.listPendingInteractions.mockRejectedValue(new Error("down"));
  await approvalStore.reloadPending();
  assert.ok(approvalStore.get("ia_1"));
});

test("reloadPending drops a pending entry the server no longer lists", async () => {
  approvalStore.onRequested({ type: "approval_requested", interaction: record() });
  approvalStore.onRequested({ type: "approval_requested", interaction: record({ id: "ia_2" }) });
  api.listPendingInteractions.mockResolvedValue([record({ id: "ia_2" })]);
  await approvalStore.reloadPending();
  assert.equal(approvalStore.get("ia_1"), undefined); // answered elsewhere during an outage
  assert.ok(approvalStore.get("ia_2"));
});

test("reloadPending keeps resolved entries, a request that arrived during the GET, and an answer in flight", async () => {
  approvalStore.onRequested({
    type: "approval_requested",
    interaction: record({ id: "ia_done", state: "accepted", resolved_by: "user" }),
  });
  approvalStore.onRequested({ type: "approval_requested", interaction: record({ id: "ia_busy" }) });
  api.answerInteraction.mockReturnValue(new Promise(() => {}));
  void approvalStore.answer("ia_busy", "accept");
  let list: (r: Interaction[]) => void = () => {};
  api.listPendingInteractions.mockReturnValue(new Promise((r) => (list = r)));
  const reloading = approvalStore.reloadPending();
  approvalStore.onRequested({ type: "approval_requested", interaction: record({ id: "ia_new" }) });
  list([]);
  await reloading;
  assert.equal(approvalStore.get("ia_done")?.interaction.state, "accepted");
  assert.ok(approvalStore.get("ia_new"));
  assert.equal(approvalStore.get("ia_busy")?.answering, true);
});

test("a reload that lands after clear() (sign-out) writes nothing back", async () => {
  let list: (r: Interaction[]) => void = () => {};
  api.listPendingInteractions.mockReturnValue(new Promise((r) => (list = r)));
  const reloading = approvalStore.reloadPending();
  approvalStore.clear();
  list([record()]);
  await reloading;
  assert.equal(approvalStore.get("ia_1"), undefined);
});

test("connect() twice subscribes once: one stream open reloads pending once", async () => {
  api.listPendingInteractions.mockResolvedValue([record({ id: "ia_2" })]);
  approvalStore.connect();
  approvalStore.connect();
  eventStream.start();
  stream().emit("open");
  await vi.waitFor(() => assert.ok(approvalStore.get("ia_2"), "the open reloaded pending"));
  assert.equal(api.listPendingInteractions.mock.calls.length, 1);
});

test("approval events from the stream reach the store after connect()", () => {
  approvalStore.connect();
  eventStream.start();
  stream().emit("approval_requested", { type: "approval_requested", interaction: record() });
  assert.equal(approvalStore.get("ia_1")?.interaction.state, "pending");
  stream().emit("approval_resolved", {
    type: "approval_resolved",
    interaction_id: "ia_1",
    state: "accepted",
    resolved_by: "user",
  });
  assert.equal(approvalStore.get("ia_1")?.interaction.state, "accepted");
});

test("disconnect() after a double connect() stops every stream event", async () => {
  approvalStore.connect();
  approvalStore.connect();
  approvalStore.disconnect();
  eventStream.start();
  stream().emit("approval_requested", { type: "approval_requested", interaction: record() });
  stream().emit("open");
  await Promise.resolve();
  assert.equal(approvalStore.get("ia_1"), undefined);
  assert.equal(api.listPendingInteractions.mock.calls.length, 0);
});

// Review TECH-4: endSession disconnects, and then the shell's unmount disconnects again.
test("disconnect() twice is harmless, and a later connect() subscribes once", async () => {
  approvalStore.connect();
  approvalStore.disconnect();
  assert.doesNotThrow(() => approvalStore.disconnect());
  eventStream.start();
  stream().emit("approval_requested", { type: "approval_requested", interaction: record() });
  assert.equal(approvalStore.get("ia_1"), undefined, "no subscription is left");

  api.listPendingInteractions.mockResolvedValue([record({ id: "ia_2" })]);
  approvalStore.connect();
  stream().emit("open");
  await vi.waitFor(() => assert.ok(approvalStore.get("ia_2"), "the open reloaded pending"));
  assert.equal(api.listPendingInteractions.mock.calls.length, 1);
});

// Review CI-4: the stream does not replay what it missed while down, so every reopen reloads.
test("a reconnect after a drop reloads pending approvals again", async () => {
  approvalStore.connect();
  eventStream.start();
  api.listPendingInteractions.mockResolvedValueOnce([record({ id: "ia_kept" }), record({ id: "ia_gone" })]);
  stream().emit("open");
  await vi.waitFor(() => assert.ok(approvalStore.get("ia_gone"), "the first open reloaded pending"));

  // A transient drop: the source is still CONNECTING, so EventSource retries by itself.
  api.listPendingInteractions.mockResolvedValueOnce([record({ id: "ia_kept" }), record({ id: "ia_new" })]);
  stream().emit("error");
  stream().emit("open");

  await vi.waitFor(() => assert.ok(approvalStore.get("ia_new"), "the reopen reloaded pending"));
  assert.equal(api.listPendingInteractions.mock.calls.length, 2);
  assert.equal(approvalStore.get("ia_gone"), undefined, "the second list replaced the first");
  assert.ok(approvalStore.get("ia_kept"));
});

test("a CLOSED drop that start() reopens on a new source reloads pending approvals again", async () => {
  approvalStore.connect();
  eventStream.start();
  api.listPendingInteractions.mockResolvedValueOnce([record({ id: "ia_gone" })]);
  stream().emit("open");
  await vi.waitFor(() => assert.ok(approvalStore.get("ia_gone"), "the first open reloaded pending"));

  const first = stream();
  first.readyState = FakeEventSource.CLOSED;
  first.emit("error");
  eventStream.start();
  assert.equal(FakeEventSource.all.length, 2, "start() opened a new source");
  api.listPendingInteractions.mockResolvedValueOnce([record({ id: "ia_new" })]);
  FakeEventSource.all[1].emit("open");

  await vi.waitFor(() => assert.ok(approvalStore.get("ia_new"), "the new source's open reloaded pending"));
  assert.equal(api.listPendingInteractions.mock.calls.length, 2);
  assert.equal(approvalStore.get("ia_gone"), undefined);
});
