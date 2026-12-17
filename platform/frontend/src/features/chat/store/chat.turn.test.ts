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

/* A chat turn settles exactly once, from its POST reply or its `turn_done` event,
 * whichever arrives first, and only while it is still the turn this tab waits on
 * (issue #334; `backend/CONTRACT.md`, "Delivery"). The harness is chat.test.ts's, plus
 * the real event stream (`stream.ts` over `events.ts`) on a fake `EventSource`, so the
 * tests can count the sources and send events through the one that is open. The fake
 * backend tracks the conversation the session is bound to, and each source keeps the one
 * bound when it connected, as the backend's task relay does (`services/events.py`). */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import { baseApi } from "@/lib/api/baseApi";
import { appStore } from "@/lib/api/store";
import { eventStream } from "@/lib/api/stream";
import type {
  ChatMessageRequest,
  ChatMessageResponse,
  ConfigResponse,
  ConversationDetailResponse,
  ConversationMessage,
  SessionResponse,
  StatusEvent,
  TurnDoneEvent,
} from "@/lib/api/types";
import { chatApi } from "@/features/chat/chatApi";
import { TURN_LEASE_MS, chatStore, useChatState as tapChatState } from "./chat.ts";

vi.mock("react", () => ({
  useSyncExternalStore: (_sub: unknown, get: () => unknown) => {
    (globalThis as Record<string, unknown>).__chatTestTap = get;
    return get();
  },
}));
vi.mock("@/lib/api/client", () => {
  class StubApiError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
      this.name = "ApiError";
    }
  }
  const api = new Proxy(
    {},
    {
      get:
        (_t, k: string) =>
        (...a: unknown[]) =>
          (globalThis as unknown as { __chatTestApi: Api }).__chatTestApi[k](...a),
    },
  );
  return { ApiError: StubApiError, api };
});

/** A rebind request (`POST /api/sessions` or `/resume`) the fake backend holds until the
 * test answers it, or fails it with an HTTP status (503 by default). */
type HeldRebind = { call: string; answer: () => void; fail: (status?: number) => void };

/** The fake backend's session: the conversation it is bound to and the newest `bind_seq`
 * it applied (an older rebind is ignored). With `hold` set, each rebind that arrives waits
 * in `held` until the test answers it, and binds only then. `calls` logs every request as
 * "METHOD /path"; `sessionIds` names the next sessions created; a resume of an id in
 * `missing` reads 404; `transcripts` holds a resumed conversation's messages. */
const server = {
  bound: "",
  lastSeq: 0,
  failSessions: false,
  hold: false,
  held: [] as HeldRebind[],
  calls: [] as string[],
  sessionIds: [] as string[],
  missing: new Set<string>(),
  transcripts: new Map<string, ConversationMessage[]>(),
};

class FakeEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static all: FakeEventSource[] = [];
  /** The most sources ever open at once. */
  static peakOpen = 0;
  readyState = FakeEventSource.CONNECTING;
  closed = false;
  /** The conversation bound when this source connected: the only one whose task events it gets. */
  conversation = server.bound;
  listeners = new Map<string, Set<(ev: Event) => void>>();
  constructor(
    public url: string,
    public init?: EventSourceInit,
  ) {
    FakeEventSource.all.push(this);
    FakeEventSource.peakOpen = Math.max(FakeEventSource.peakOpen, openSources().length);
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

type Api = Record<string, (...a: unknown[]) => Promise<unknown>>;
type Item = { kind: string; text?: string };
const g = globalThis as unknown as {
  __chatTestApi: Api;
  __chatTestTap: () => Record<string, unknown>;
  sessionStorage: unknown;
};

tapChatState();
const readState = () => g.__chatTestTap();
const items = () => readState().items as Item[];
const kinds = () =>
  items().map((it) => (it.kind === "assistant" || it.kind === "user" ? `${it.kind}:${it.text}` : it.kind));

const openSources = () => FakeEventSource.all.filter((s) => !s.closed);
/** The one open `EventSource`. */
const openSource = () => {
  const open = openSources();
  assert.equal(open.length, 1, "expected exactly one open EventSource");
  return open[0];
};
/** Each source opened after the first `from`, as [the conversation it connected for, closed]. */
const sourcesSince = (from: number) => FakeEventSource.all.slice(from).map((s) => [s.conversation, s.closed]);

/** Deliver a task event as the backend's relay does: only to the open sources that
 * connected while the session was bound to `conversationId`. */
function relayTaskEvent(conversationId: string, type: string, data: unknown): void {
  for (const source of FakeEventSource.all) {
    if (!source.closed && source.conversation === conversationId) source.emit(type, data);
  }
}

/** Send events through the open source, as the backend would. */
const stream = () => {
  const source = openSource();
  return {
    onStatus: (e: StatusEvent) => source.emit("status", e),
    onTurnDone: (e: TurnDoneEvent) => source.emit("turn_done", e),
    onOpen: () => source.emit("open"),
  };
};

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const answer = (turnId: string, text: string): ChatMessageResponse => ({
  turn_id: turnId,
  status: "answer",
  response_text: text,
});

const config: ConfigResponse = {
  profiles: [],
  chat_intro: "",
  chat_suggestion_title: "",
  workflow_suggestions: [],
  auto_approve_steps: false,
  max_upload_bytes: 1024,
};
const session = (id: string): SessionResponse => ({
  conversation_id: id,
  profile: "p",
  chat_intro: "",
  chat_suggestion_title: "",
  workflow_suggestions: [],
  auto_approve_steps: false,
});
const detail = (id: string): ConversationDetailResponse => ({
  conversation_id: id,
  title: "A chat",
  profile: "p",
  auto_approve_steps: false,
  messages: server.transcripts.get(id) ?? [],
  artifacts: [],
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Bind the fake session to `conversationId`, unless a newer rebind already won. Returns
 * null once bound, or the HTTP status the test failed the held request with. */
async function bind(request: Request, conversationId: string): Promise<number | null> {
  const { bind_seq } = (await request.clone().json()) as { bind_seq: number };
  if (server.hold) {
    const call = `${request.method} ${new URL(request.url).pathname}`;
    const failed = await new Promise<number | null>((resolve) => {
      server.held.push({ call, answer: () => resolve(null), fail: (status = 503) => resolve(status) });
    });
    if (failed !== null) return failed;
  }
  if (bind_seq > server.lastSeq) {
    server.lastSeq = bind_seq;
    server.bound = conversationId;
  }
  return null;
}

/** The sidebar's list query on the app's store: how often it was fetched, and its unsubscribe. */
const list = { fetches: 0, unsubscribe: null as (() => void) | null };

/** Subscribe the conversation list as the sidebar does, and wait for its first fetch. */
async function watchList(): Promise<void> {
  const sub = appStore.dispatch(chatApi.endpoints.getRecentConversations.initiate());
  list.unsubscribe = sub.unsubscribe;
  await sub;
  assert.equal(list.fetches, 1);
}

/** Wait until the list has been fetched at least `atLeast` times and no fetch is running or
 * queued, then return the count. A refetch queued behind a running one starts as that one
 * ends, so an idle list has made every fetch it will make. */
async function settledListFetches(atLeast: number): Promise<number> {
  await vi.waitFor(() => {
    assert.ok(list.fetches >= atLeast, `the list was fetched ${list.fetches} times`);
    assert.notEqual(chatApi.endpoints.getRecentConversations.select()(appStore.getState()).status, "pending");
  });
  return list.fetches;
}

const unavailable = () => json({ detail: "Session store unavailable" }, 503);
/** The reply to a held rebind the test failed with `status`: a 404 or 503 with the backend's
 * detail, a 500 with its detail, or (any other status) a proxy's HTML error page. */
const failedWith = (status: number) => {
  if (status === 404) return json({ detail: "Conversation not found." }, 404);
  if (status === 503) return unavailable();
  if (status === 500) return json({ detail: "Conversation store failed" }, 500);
  return new Response("<html>Bad Gateway</html>", { status, headers: { "content-type": "text/html" } });
};

/** The session-setup routes: the first session is conv-A, each New chat after it a fresh
 * conversation, and every resume reopens the conversation it names. */
function serveSessions(): void {
  let sessions = 0;
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const request = input as Request;
    const path = new URL(request.url).pathname;
    server.calls.push(`${request.method} ${path}`);
    if (request.method === "GET" && path === "/api/config") return json(config);
    if (request.method === "POST" && path === "/api/sessions") {
      if (server.failSessions) return unavailable();
      sessions += 1;
      const id = server.sessionIds.shift() ?? (sessions === 1 ? "conv-A" : `conv-new-${sessions}`);
      const failed = await bind(request, id);
      return failed === null ? json(session(id)) : failedWith(failed);
    }
    if (request.method === "GET" && path === "/api/conversations/recent") {
      list.fetches += 1;
      return json({ available: true, conversations: [] });
    }
    const resumed = /^\/api\/conversations\/([^/]+)\/resume$/.exec(path);
    if (request.method === "POST" && resumed) {
      const id = decodeURIComponent(resumed[1]);
      if (server.missing.has(id)) return json({ detail: "Conversation not found." }, 404);
      const failed = await bind(request, id);
      return failed === null ? json(detail(id)) : failedWith(failed);
    }
    throw new TypeError(`no route for ${request.method} ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
}

/** The POSTs this test's turns send, each held until the test settles it. */
let sends: { body: ChatMessageRequest; reply: ReturnType<typeof deferred<ChatMessageResponse>> }[];
let getTurn: (id: string) => Promise<unknown>;

beforeEach(async () => {
  const backing = new Map<string, string>();
  g.sessionStorage = {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => void backing.set(k, v),
    removeItem: (k: string) => void backing.delete(k),
  };
  FakeEventSource.all = [];
  FakeEventSource.peakOpen = 0;
  vi.stubGlobal("EventSource", FakeEventSource);
  Object.assign(server, {
    bound: "",
    lastSeq: 0,
    failSessions: false,
    hold: false,
    held: [],
    calls: [],
    sessionIds: [],
    missing: new Set(),
    transcripts: new Map(),
  });
  Object.assign(list, { fetches: 0, unsubscribe: null });
  serveSessions();
  sends = [];
  getTurn = () => Promise.reject(new Error("getTurn not expected"));
  g.__chatTestApi = {
    sendMessage: (body) => {
      const reply = deferred<ChatMessageResponse>();
      sends.push({ body: body as ChatMessageRequest, reply });
      return reply.promise;
    },
    getTurn: (id) => getTurn(id as string),
  };
  // As LayoutApp does: start the session setup, subscribe chat, then start the stream,
  // which bootstrap keeps closed until its first bind has answered.
  const boot = chatStore.bootstrap();
  chatStore.connect();
  eventStream.start();
  await boot;
});
// The stores and the stream are module singletons, and the cache would keep the config.
afterEach(() => {
  list.unsubscribe?.();
  chatStore.clear();
  eventStream.stop();
  appStore.dispatch(baseApi.util.resetApiState());
  vi.unstubAllGlobals();
});

/** Make every turn lookup fail and record it, for a test that expects none: the default
 * `getTurn` rejection is swallowed by the store, so it alone would not catch a stray one. */
function recordLookups(): string[] {
  const looked: string[] = [];
  getTurn = async (t) => {
    looked.push(t);
    throw new Error("unexpected lookup");
  };
  return looked;
}

/** Send `text` and return its turn id. */
async function send(text: string): Promise<string> {
  void chatStore.sendTurn(text);
  await tick();
  const id = sends.at(-1)?.body.turn_id;
  assert.ok(id, "the POST carries a turn id");
  return id;
}

test("each turn sends a fresh turn id and settles from its POST reply", async () => {
  const id = await send("q1");
  assert.equal(readState().awaiting, true);
  sends[0].reply.resolve(answer(id, "a1"));
  await tick();
  assert.deepEqual(kinds(), ["user:q1", "assistant:a1"]);
  assert.equal(readState().awaiting, false);

  const id2 = await send("q2");
  assert.notEqual(id2, id);
});

test("turn_done first, then the POST reply: one answer", async () => {
  const id = await send("q");
  stream().onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
  assert.equal(readState().awaiting, false);
  sends[0].reply.resolve(answer(id, "a"));
  await tick();
  assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
});

test("POST reply first, then turn_done: one answer", async () => {
  const id = await send("q");
  sends[0].reply.resolve(answer(id, "a"));
  await tick();
  stream().onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
  assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
});

test("a dropped POST is settled by turn_done", async () => {
  const id = await send("q");
  getTurn = async () => ({ turn_id: id, state: "running" });
  sends[0].reply.reject(new TypeError("Failed to fetch"));
  await tick();
  assert.equal(readState().awaiting, true, "still running server-side");
  stream().onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
  assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
  assert.equal(readState().awaiting, false);
});

test("a dropped POST of a turn that already finished is settled by one lookup", async () => {
  const id = await send("q");
  const looked: string[] = [];
  getTurn = async (t) => {
    looked.push(t);
    return { turn_id: id, state: "done", response: answer(id, "a") };
  };
  sends[0].reply.reject(new TypeError("Failed to fetch"));
  await tick();
  assert.deepEqual(looked, [id]);
  assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
});

test("a gateway timeout is treated like a dropped POST", async () => {
  const id = await send("q");
  getTurn = async () => ({ turn_id: id, state: "done", response: answer(id, "a") });
  sends[0].reply.reject(new ApiError(504, "Gateway Timeout"));
  await tick();
  assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
});

test("a dropped POST the backend never saw ends the turn with an error", async () => {
  const id = await send("q");
  getTurn = async () => {
    throw new ApiError(404, "No such turn.");
  };
  sends[0].reply.reject(new TypeError("Failed to fetch"));
  await tick();
  assert.deepEqual(kinds(), ["user:q", "error"]);
  assert.equal(readState().awaiting, false);
  void id;
});

test("a 409 (turn id already sent) keeps waiting for the running copy's turn_done", async () => {
  const id = await send("q");
  getTurn = async () => ({ turn_id: id, state: "running" });
  sends[0].reply.reject(new ApiError(409, "This session already sent a turn with this turn_id"));
  await tick();
  assert.deepEqual(kinds(), ["user:q"]);
  assert.equal(readState().awaiting, true);
  stream().onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
  assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
});

test("a backend error reply is shown as is, with no lookup", async () => {
  const looked = recordLookups();
  await send("q");
  sends[0].reply.reject(new ApiError(422, "bad request"));
  await tick();
  assert.deepEqual(looked, []);
  assert.deepEqual(kinds(), ["user:q", "error"]);
  assert.equal(readState().awaiting, false);
});

test("a stream reconnect asks once where the awaited turn stands", async () => {
  const id = await send("q");
  const looked: string[] = [];
  getTurn = async (t) => {
    looked.push(t);
    return { turn_id: id, state: "running" };
  };
  sends[0].reply.reject(new TypeError("Failed to fetch"));
  await tick();
  assert.equal(readState().awaiting, true);

  getTurn = async (t) => {
    looked.push(t);
    return { turn_id: id, state: "done", response: answer(id, "a") };
  };
  stream().onOpen();
  await tick();
  assert.deepEqual(looked, [id, id], "the failed POST's lookup, then one on reconnect");
  assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
  assert.equal(readState().awaiting, false);
});

test("a reconnect lookup that reads 404 while the POST is in flight leaves the turn to the POST", async () => {
  const id = await send("q");
  getTurn = async () => {
    throw new ApiError(404, "No such turn."); // not started yet, or a backend without the route
  };
  stream().onOpen();
  await tick();
  assert.deepEqual(kinds(), ["user:q"]);
  assert.equal(readState().awaiting, true);

  sends[0].reply.resolve(answer(id, "a"));
  await tick();
  assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
});

test("a stream (re)connect with no turn in flight reads nothing", async () => {
  const looked = recordLookups();
  stream().onOpen();
  await tick();
  assert.deepEqual(looked, []);
  assert.deepEqual(kinds(), []);
});

test("a send with no conversation and no bootstrap in flight shows an error and sends nothing", async () => {
  chatStore.clear(); // no conversation is open and no bootstrap is running to open one
  await chatStore.sendTurn("q");
  assert.equal(sends.length, 0);
  assert.deepEqual(kinds(), ["user:q", "error"]);
  assert.equal(readState().awaiting, false);
});

test("another turn's turn_done (another tab) is ignored", async () => {
  await send("q");
  stream().onTurnDone({
    type: "turn_done",
    turn_id: "other-tab-turn",
    response: answer("other-tab-turn", "x"),
  });
  assert.deepEqual(kinds(), ["user:q"]);
  assert.equal(readState().awaiting, true);
});

test("stop, then resend: the stopped turn's late reply and turn_done are ignored", async () => {
  const first = await send("first");
  chatStore.stop();
  const second = await send("second");

  sends[0].reply.resolve(answer(first, "R1"));
  stream().onTurnDone({ type: "turn_done", turn_id: first, response: answer(first, "R1") });
  await tick();
  assert.deepEqual(kinds(), ["user:first", "user:second"]);
  assert.equal(readState().awaiting, true, "the second turn is still running");

  sends[1].reply.resolve(answer(second, "R2"));
  await tick();
  assert.deepEqual(kinds(), ["user:first", "user:second", "assistant:R2"]);
  assert.equal(readState().awaiting, false);
});

test("a settled turn's late POST failure doesn't end the next turn", async () => {
  const first = await send("first");
  stream().onTurnDone({ type: "turn_done", turn_id: first, response: answer(first, "R1") });
  await send("second");

  sends[0].reply.reject(new ApiError(500, "late"));
  await tick();
  assert.equal(readState().awaiting, true);
  assert.deepEqual(kinds(), ["user:first", "assistant:R1", "user:second"]);
});

test("a turn_done after switching conversation adds nothing to the one on screen", async () => {
  const id = await send("q");
  await chatStore.loadConversation("conv-B");
  stream().onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
  sends[0].reply.resolve(answer(id, "a"));
  await tick();
  assert.deepEqual(kinds(), []);
  assert.equal(readState().awaiting, false);
});

test("an auto-approved plan delivered by turn_done starts the next turn", async () => {
  const id = await send("q");
  stream().onTurnDone({
    type: "turn_done",
    turn_id: id,
    response: { turn_id: id, status: "plan_ready", plan: { steps: [] }, auto_approve: true },
  });
  await tick();
  assert.equal(sends.length, 2);
  assert.equal(sends[1].body.plan_approved, true);
  assert.equal(readState().awaiting, true, "the approval turn is in flight");
});

/* --- the stream follows the bound conversation (backend/app/routers/events.py) ------- */

/** Wait until `n` rebind requests are held at the fake backend, and return them. */
async function heldRebinds(n: number): Promise<HeldRebind[]> {
  await vi.waitFor(() => assert.equal(server.held.length, n, "rebind requests at the backend"));
  return server.held;
}

/** As endSession() then a sign-in do: stop the stream, end chat's session, then run
 * LayoutApp's bootstrap, subscribe and start. Returns the bootstrap. */
function signInAgain(how: "lost" | "logout"): Promise<void> {
  eventStream.stop();
  if (how === "lost") chatStore.suspendForReauth();
  else chatStore.clear();
  server.bound = ""; // the new session is bound to nothing yet
  const boot = chatStore.bootstrap();
  chatStore.connect();
  eventStream.start();
  return boot;
}

test("a sign-in opens one stream, after bootstrap has bound its conversation", () => {
  assert.deepEqual(sourcesSince(0), [["conv-A", false]]);
});

test.each([
  ["New chat", () => chatStore.reset(), "POST /api/sessions", "conv-new-2"],
  [
    "reopening another conversation",
    () => chatStore.loadConversation("conv-B"),
    "POST /api/conversations/conv-B/resume",
    "conv-B",
  ],
] as const)(
  "%s closes the stream before its request and opens one for the new conversation after the answer",
  async (_name, rebind, call, conversationId) => {
    const old = openSource();
    server.hold = true;
    const done = rebind();
    const [request] = await heldRebinds(1);
    assert.equal(request.call, call);
    assert.equal(old.closed, true, "the old source closed before the request went out");
    assert.equal(openSources().length, 0, "no source is open while the request is out");

    request.answer();
    await done;
    assert.equal(readState().conversationId, conversationId);
    assert.deepEqual(sourcesSince(1), [[conversationId, false]]);
    assert.equal(FakeEventSource.peakOpen, 1, "never two sources open at once");
  },
);

test.each([
  ["a fresh sign-in after logout", "logout", "POST /api/sessions", "conv-new-2"],
  ["a sign-in after a lost session", "lost", "POST /api/conversations/conv-A/resume", "conv-A"],
] as const)(
  "%s opens no stream before its first bind answers, then exactly one",
  async (_name, how, call, conversationId) => {
    const before = FakeEventSource.all.length;
    server.hold = true;
    const boot = signInAgain(how);
    const [request] = await heldRebinds(1);
    assert.equal(request.call, call);
    assert.equal(openSources().length, 0, "LayoutApp's start() opens nothing while the bind is out");

    request.answer();
    await boot;
    assert.equal(readState().conversationId, conversationId);
    assert.deepEqual(sourcesSince(before), [[conversationId, false]]);
  },
);

test("New chat and reopening another conversation each reopen the stream once, and chat stays subscribed", async () => {
  const before = FakeEventSource.all.length;
  await chatStore.reset();
  assert.deepEqual(sourcesSince(before), [["conv-new-2", false]]);
  assert.equal(FakeEventSource.all[before - 1].closed, true, "the old source is closed");

  await chatStore.loadConversation("conv-B");
  assert.deepEqual(sourcesSince(before), [
    ["conv-new-2", true],
    ["conv-B", false],
  ]);

  const id = await send("q");
  stream().onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
  assert.deepEqual(kinds(), ["user:q", "assistant:a"], "the reopened source still reaches chat");
});

test("reopening the conversation already bound keeps the EventSource", async () => {
  const open = openSource();
  await chatStore.loadConversation("conv-A");
  assert.equal(readState().conversationId, "conv-A");
  assert.equal(openSource(), open);
  assert.equal(FakeEventSource.all.length, 1, "no source was opened");
});

test("a superseded rebind that answers after the winner leaves one source, for the winner", async () => {
  server.hold = true;
  const superseded = chatStore.loadConversation("conv-B");
  const winner = chatStore.loadConversation("conv-C");
  const [toB, toC] = await heldRebinds(2);

  toC.answer();
  await winner;
  assert.equal(openSources().length, 0, "the superseded request still holds the stream closed");
  toB.answer();
  await superseded;

  assert.equal(readState().conversationId, "conv-C");
  assert.deepEqual(sourcesSince(1), [["conv-C", false]]);
});

test("rapid switching answered out of order never has two sources open", async () => {
  server.hold = true;
  const newChat = chatStore.reset();
  const toB = chatStore.loadConversation("conv-B");
  const toC = chatStore.loadConversation("conv-C");
  const [sessionReq, resumeB, resumeC] = await heldRebinds(3);
  assert.equal(openSources().length, 0);

  resumeC.answer();
  await toC;
  assert.equal(openSources().length, 0, "after the winner: two requests still out");
  sessionReq.answer();
  await newChat;
  assert.equal(openSources().length, 0, "after New chat: one request still out");
  resumeB.answer();
  await toB;
  assert.equal(readState().conversationId, "conv-C");
  assert.deepEqual(sourcesSince(1), [["conv-C", false]], "one source, for the winner");
  assert.equal(FakeEventSource.peakOpen, 1, "never two sources open at once");
});

test("a New chat that fails (503) closes the stream while it is out and leaves one source open", async () => {
  server.hold = true;
  const newChat = chatStore.reset();
  const [request] = await heldRebinds(1);
  assert.equal(openSources().length, 0);

  request.fail();
  await newChat;
  assert.deepEqual(kinds(), ["error"], "the failed New chat says so");
  assert.equal(readState().conversationId, "conv-A");
  assert.deepEqual(sourcesSince(1), [["conv-A", false]]);
});

test("runWorkflow opens a new chat and sends the workflow and its inputs there, before the turn ends", async () => {
  const error = await chatStore.runWorkflow({
    workflowId: "comprehensive_material_analysis",
    name: "Comprehensive Material Analysis",
    inputs: { material_id: "SS316", "context.temperature_c": 300 },
  });
  assert.equal(error, null);
  assert.equal(readState().conversationId, "conv-new-2");
  assert.deepEqual(kinds(), ["user:Run Comprehensive Material Analysis"]);
  assert.equal(readState().awaiting, true, "the turn is running in the new chat");
  assert.equal(sends.length, 1);
  const { body } = sends[0];
  assert.equal(body.query, "Run Comprehensive Material Analysis");
  assert.equal(body.workflow_id, "comprehensive_material_analysis");
  assert.deepEqual(body.workflow_inputs, { material_id: "SS316", "context.temperature_c": 300 });

  sends[0].reply.resolve(answer(body.turn_id!, "done"));
  await vi.waitFor(() =>
    assert.deepEqual(kinds(), ["user:Run Comprehensive Material Analysis", "assistant:done"]),
  );
});

test("runWorkflow with no inputs sends the workflow alone", async () => {
  await chatStore.runWorkflow({ workflowId: "patriotic_usa_png", name: "Patriotic USA PNG", inputs: {} });
  assert.equal(sends[0].body.workflow_id, "patriotic_usa_png");
  assert.equal(sends[0].body.workflow_inputs, null);
});

test("runWorkflow whose new chat fails (503) says why and sends nothing", async () => {
  server.failSessions = true;
  const error = await chatStore.runWorkflow({ workflowId: "w", name: "W", inputs: {} });
  assert.equal(typeof error, "string");
  assert.ok(error);
  assert.equal(sends.length, 0);
  assert.deepEqual(kinds(), [], "the error is the caller's to show, not the chat's");
});

test.each([
  ["opens", (request: HeldRebind) => request.answer()],
  ["fails", (request: HeldRebind) => request.fail()],
])("runWorkflow whose new chat %s after another chat took over sends nothing there", async (_end, end) => {
  server.hold = true;
  const run = chatStore.runWorkflow({ workflowId: "w", name: "W", inputs: {} });
  const other = chatStore.loadConversation("conv-B");
  const [session, resume] = await heldRebinds(2);
  resume.answer();
  await other;
  end(session);

  assert.equal(await run, "Another chat was opened before the run started.");
  assert.equal(sends.length, 0);
  assert.equal(readState().conversationId, "conv-B");
});

test("a workflow attached in the composer goes with the message, and alone it still sends", async () => {
  const workflow = { workflowId: "w", name: "W", version: "1.0" };
  void chatStore.sendTurn("SS316 at 350", [], workflow);
  await tick();
  assert.deepEqual(
    { ...sends[0].body, turn_id: undefined },
    {
      query: "SS316 at 350",
      upload_ids: null,
      workflow_id: "w",
      selection_source: "composer",
      turn_id: undefined,
    },
  );
  const bubble = items()[0] as Item & { workflow?: unknown };
  assert.deepEqual(bubble.workflow, { name: "W", version: "1.0" });
  sends[0].reply.resolve(answer(sends[0].body.turn_id!, "done"));
  await vi.waitFor(() => assert.equal(readState().awaiting, false));

  void chatStore.sendTurn("  ", [], workflow);
  await tick();
  assert.equal(sends[1].body.query, "");
  assert.equal((items().at(-1) as Item).text, "", "no text in the bubble, only the workflow");
});

test("a file sent with no text shows as an uploaded file", async () => {
  const upload = { upload_id: "u-2", name: "part.stl", mime_type: "model/stl", size_bytes: 40213 };
  void chatStore.sendTurn("", [upload]);
  await tick();
  assert.equal((items()[0] as Item).text, "(uploaded file)");
  assert.deepEqual(sends[0].body.upload_ids, [upload]);
  assert.equal(sends[0].body.workflow_id, undefined);
});

test("a send with no text, no file and no workflow does nothing", async () => {
  await chatStore.sendTurn("   ");
  assert.equal(sends.length, 0);
  assert.deepEqual(kinds(), []);
});

test("a task backgrounded after New chat reports its end through the reopened stream", async () => {
  await chatStore.reset();
  g.__chatTestApi.sendMessage = async (body) => ({
    turn_id: (body as ChatMessageRequest).turn_id,
    status: "backgrounded",
    task_id: "task-1",
    message: "Running in the background",
  });
  await chatStore.sendTurn("long job");
  assert.deepEqual(kinds(), ["user:long job", "tool"]);

  relayTaskEvent("conv-new-2", "task_done", {
    type: "task_done",
    task_id: "task-1",
    state: "completed",
    response: answer("t-bg", "the result"),
  });
  assert.deepEqual(kinds(), ["user:long job", "tool", "assistant:the result"]);
  const tool = items().find((it) => it.kind === "tool") as { done?: boolean };
  assert.equal(tool.done, true, "the task's step is closed");
});

/** Close the open source for good, as a 401 or a proxy 5xx does, with the session probe alive. */
async function killStream(): Promise<FakeEventSource> {
  g.__chatTestApi.me = async () => ({ identifier: "user-1", role: "user", provider: "local" });
  const dead = openSource();
  dead.readyState = FakeEventSource.CLOSED;
  dead.emit("error");
  await vi.waitFor(() => assert.deepEqual(kinds(), ["error"], "the probe found the session alive"));
  return dead;
}

test("after the stream closes for good, a New chat whose session fails still opens a new EventSource", async () => {
  const dead = await killStream();
  server.failSessions = true;
  const before = FakeEventSource.all.length;
  await chatStore.reset();
  assert.deepEqual(kinds(), ["error"], "New chat clears the transcript, then says it failed");
  assert.equal(dead.closed, true);
  assert.deepEqual(sourcesSince(before), [["conv-A", false]], "the dead source is replaced");

  const id = await send("q");
  stream().onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
  assert.deepEqual(kinds(), ["error", "user:q", "assistant:a"], "the new source reaches chat");
});

test("after the stream closes for good, reopening the conversation already bound opens a new EventSource", async () => {
  const dead = await killStream();
  const before = FakeEventSource.all.length;
  await chatStore.loadConversation("conv-A");
  assert.equal(dead.closed, true);
  assert.deepEqual(sourcesSince(before), [["conv-A", false]]);
});

/* --- the re-checks after the lease (backend/CONTRACT.md, GET /api/chat/turns) -------- */

/** Settle pending promises (and any 0 ms timer) under fake timers. */
const flush = () => vi.advanceTimersByTimeAsync(0);

test("a 'running' lookup is checked once more after the lease; a dead worker's turn then ends", async () => {
  const id = await send("q");
  vi.useFakeTimers();
  try {
    const looked: string[] = [];
    let answer: "running" | "gone" = "running";
    getTurn = async (t) => {
      looked.push(t);
      if (answer === "gone") throw new ApiError(404, "No such turn.");
      return { turn_id: id, state: "running" };
    };
    sends[0].reply.reject(new TypeError("Failed to fetch"));
    await flush();
    assert.deepEqual(looked, [id]);
    assert.equal(readState().awaiting, true);

    answer = "gone"; // the worker died; its lease ran out
    await vi.advanceTimersByTimeAsync(TURN_LEASE_MS - 1);
    assert.deepEqual(looked, [id], "not before the lease");
    await vi.advanceTimersByTimeAsync(10_000);
    await flush();
    assert.deepEqual(looked, [id, id]);
    assert.deepEqual(kinds(), ["user:q", "error"]);
    assert.equal(readState().awaiting, false);
  } finally {
    vi.useRealTimers();
  }
});

test("re-checks are capped: a live turn answering 'running' again isn't polled", async () => {
  const id = await send("q");
  vi.useFakeTimers();
  try {
    const looked: string[] = [];
    getTurn = async (t) => {
      looked.push(t);
      return { turn_id: id, state: "running" };
    };
    sends[0].reply.reject(new TypeError("Failed to fetch"));
    await flush();
    await vi.advanceTimersByTimeAsync(10 * TURN_LEASE_MS);
    await flush();
    assert.equal(looked.length, 3, "one lookup after the failed POST, then two re-checks, nothing more");
    assert.equal(readState().awaiting, true);

    stream().onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
    assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
  } finally {
    vi.useRealTimers();
  }
});

test("a worker that dies after a late renewal still ends the turn at the next re-check", async () => {
  const id = await send("q");
  vi.useFakeTimers();
  try {
    let reads = 0;
    getTurn = async () => {
      reads += 1;
      if (reads >= 3) throw new ApiError(404, "No such turn."); // the lease finally ran out
      return { turn_id: id, state: "running" };
    };
    sends[0].reply.reject(new TypeError("Failed to fetch"));
    await flush();
    await vi.advanceTimersByTimeAsync(TURN_LEASE_MS + 10_000);
    assert.equal(reads, 2);
    assert.equal(readState().awaiting, true, "the first re-check still read 'running'");
    await vi.advanceTimersByTimeAsync(TURN_LEASE_MS + 10_000);
    assert.equal(reads, 3);
    assert.deepEqual(kinds(), ["user:q", "error"]);
    assert.equal(readState().awaiting, false);
  } finally {
    vi.useRealTimers();
  }
});

test("a lookup that fails outright after a dropped POST is retried after the lease", async () => {
  const id = await send("q");
  vi.useFakeTimers();
  try {
    let reads = 0;
    getTurn = async () => {
      reads += 1;
      if (reads === 1) throw new TypeError("Failed to fetch"); // backend briefly unreachable
      return { turn_id: id, state: "done", response: answer(id, "a") };
    };
    sends[0].reply.reject(new TypeError("Failed to fetch"));
    await flush();
    assert.equal(readState().awaiting, true);
    await vi.advanceTimersByTimeAsync(TURN_LEASE_MS + 10_000);
    assert.equal(reads, 2);
    assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
  } finally {
    vi.useRealTimers();
  }
});

test("no re-check is armed while the POST is in flight", async () => {
  const id = await send("q");
  vi.useFakeTimers();
  try {
    let reads = 0;
    getTurn = async () => {
      reads += 1;
      return { turn_id: id, state: "running" };
    };
    stream().onOpen(); // a reconnect mid-turn reads once
    await flush();
    await vi.advanceTimersByTimeAsync(3 * TURN_LEASE_MS);
    assert.equal(reads, 1, "the pending POST settles the turn, not a timer");
    sends[0].reply.resolve(answer(id, "a"));
    await flush();
    assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
  } finally {
    vi.useRealTimers();
  }
});

test("repeated reconnects keep a single pending re-check", async () => {
  const id = await send("q");
  vi.useFakeTimers();
  try {
    const looked: string[] = [];
    getTurn = async (t) => {
      looked.push(t);
      return { turn_id: id, state: "running" };
    };
    sends[0].reply.reject(new TypeError("Failed to fetch"));
    await flush(); // the POST failure's lookup arms the re-check
    await vi.advanceTimersByTimeAsync(30_000);
    stream().onOpen();
    await flush();
    await vi.advanceTimersByTimeAsync(10_000);
    stream().onOpen();
    await flush();
    assert.equal(looked.length, 3, "each reconnect reads once");
    // Still the first one: due 65 s after the first lookup, not after a reconnect.
    await vi.advanceTimersByTimeAsync(TURN_LEASE_MS + 5_000 - 40_000 - 1);
    assert.equal(looked.length, 3, "not before it is due");
    await vi.advanceTimersByTimeAsync(1);
    assert.equal(looked.length, 4, "the one re-check, on time");
    // A reconnect that armed its own timer would fire at 30 s + 65 s = 95 s. The next
    // re-check comes 65 s after the first one (130 s), and it is the last.
    await vi.advanceTimersByTimeAsync(TURN_LEASE_MS);
    assert.equal(looked.length, 4, "no second timer from the reconnects");
    await vi.advanceTimersByTimeAsync(10 * TURN_LEASE_MS);
    assert.equal(looked.length, 5, "one lookup per reconnect, plus the capped re-checks");
  } finally {
    vi.useRealTimers();
  }
});

test("a turn settled before the re-check is due cancels it", async () => {
  const id = await send("q");
  vi.useFakeTimers();
  try {
    const looked: string[] = [];
    getTurn = async (t) => {
      looked.push(t);
      return { turn_id: id, state: "running" };
    };
    sends[0].reply.reject(new TypeError("Failed to fetch"));
    await flush();
    stream().onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
    await vi.advanceTimersByTimeAsync(2 * TURN_LEASE_MS);
    await flush();
    assert.deepEqual(looked, [id]);
    assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
  } finally {
    vi.useRealTimers();
  }
});

// Covers the outcome, not the mechanism: stop() cancels the timer, and the timer's own
// activeTurn check would also make it a no-op, so either alone keeps this passing.
test("a stopped turn's pending re-check can't end the next turn", async () => {
  const first = await send("first");
  vi.useFakeTimers();
  try {
    const looked: string[] = [];
    getTurn = async (t) => {
      looked.push(t as string);
      if (looked.length > 1) throw new ApiError(404, "No such turn.");
      return { turn_id: first, state: "running" };
    };
    sends[0].reply.reject(new TypeError("Failed to fetch"));
    await flush();
    chatStore.stop();
    void chatStore.sendTurn("second");
    await flush();
    await vi.advanceTimersByTimeAsync(2 * TURN_LEASE_MS);
    await flush();
    assert.deepEqual(looked, [first]);
    assert.equal(readState().awaiting, true, "the second turn is still running");
  } finally {
    vi.useRealTimers();
  }
});

test("a second send while a turn is running is refused, so the first reply still lands", async () => {
  const first = await send("first");
  void chatStore.sendTurn("second");
  await tick();
  assert.equal(sends.length, 1, "no second POST");
  assert.deepEqual(kinds(), ["user:first"]);

  sends[0].reply.resolve(answer(first, "R1"));
  await tick();
  assert.deepEqual(kinds(), ["user:first", "assistant:R1"]);
  assert.equal(readState().awaiting, false);
});

test("stop finishes the turn's progress step, and the stopped turn's later status is ignored", async () => {
  const id = await send("q");
  const tools = () => items().filter((it) => it.kind === "tool") as { done?: boolean; name?: string }[];
  stream().onStatus({ type: "status", turn_id: id, message: "Calling an agent" });
  assert.deepEqual(
    tools().map((t) => t.done),
    [false],
  );

  chatStore.stop();
  assert.deepEqual(
    tools().map((t) => t.done),
    [true],
  );
  stream().onStatus({ type: "status", turn_id: id, message: "Still going" });
  assert.deepEqual(
    tools().map((t) => [t.name, t.done]),
    [["Calling an agent", true]],
  );
});

test("another tab's status events add no progress step", async () => {
  await send("q");
  stream().onStatus({ type: "status", turn_id: "other-tab-turn", message: "x" });
  assert.deepEqual(kinds(), ["user:q"]);
});

/* --- the other ways a wait ends, and a stopped turn's pause ------------------------- */

test("switching away and back to a running turn waits for it again, and shows its reply", async () => {
  const id = await send("q");
  await chatStore.loadConversation("conv-B");
  assert.equal(readState().awaiting, false, "conv-B has no turn running");
  await chatStore.loadConversation("conv-A");
  assert.equal(readState().awaiting, true, "conv-A's turn is still running");
  stream().onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
  assert.deepEqual(kinds(), ["assistant:a"]);
  assert.equal(readState().awaiting, false);
});

test("a turn that ends while its conversation is away adds nothing to the one on screen", async () => {
  const id = await send("q");
  await chatStore.loadConversation("conv-B");
  const before = kinds();
  stream().onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
  assert.deepEqual(kinds(), before, "no item is added to conv-B");
  await chatStore.loadConversation("conv-A");
  assert.equal(readState().awaiting, false, "its reply comes from the transcript now");
});

test("a new chat can send while the previous conversation's turn runs", async () => {
  const first = await send("q");
  await chatStore.reset();
  assert.equal(readState().awaiting, false);
  const second = await send("q2");
  assert.equal(sends.length, 2);
  stream().onTurnDone({ type: "turn_done", turn_id: first, response: answer(first, "a") });
  assert.deepEqual(kinds(), ["user:q2"], "conv-A's reply doesn't land in the new chat");
  assert.equal(readState().awaiting, true, "the new chat's own turn still runs");
  sends[1].reply.resolve(answer(second, "a2"));
  await tick();
  assert.deepEqual(kinds(), ["user:q2", "assistant:a2"]);
});

test("each conversation waits on its own turn", async () => {
  const a = await send("qa");
  await chatStore.loadConversation("conv-B");
  const b = await send("qb");
  assert.equal(sends.length, 2, "sending in conv-B isn't blocked by conv-A's turn");

  sends[0].reply.resolve(answer(a, "ra"));
  await tick();
  assert.deepEqual(kinds(), ["user:qb"]);
  assert.equal(readState().awaiting, true);

  sends[1].reply.resolve(answer(b, "rb"));
  await tick();
  assert.deepEqual(kinds(), ["user:qb", "assistant:rb"]);
  assert.equal(readState().awaiting, false);
});

test("stop ends only the turn of the conversation on screen", async () => {
  await send("qa");
  await chatStore.loadConversation("conv-B");
  await send("qb");
  chatStore.stop();
  assert.equal(readState().awaiting, false);
  await chatStore.loadConversation("conv-A");
  assert.equal(readState().awaiting, true, "conv-A's turn is still awaited");
});

test("a reconnect looks up every awaited turn", async () => {
  const a = await send("qa");
  await chatStore.loadConversation("conv-B");
  const b = await send("qb");
  const looked: string[] = [];
  getTurn = async (t) => {
    looked.push(t);
    return { turn_id: t, state: "running" };
  };
  stream().onOpen();
  await tick();
  assert.deepEqual(looked.sort(), [a, b].sort());
});

test("another conversation's status adds no step; back on it, the next status does", async () => {
  const a = await send("qa");
  await chatStore.loadConversation("conv-B");
  stream().onStatus({ type: "status", turn_id: a, message: "Calling an agent" });
  assert.deepEqual(kinds(), []);
  await chatStore.loadConversation("conv-A");
  stream().onStatus({
    type: "status",
    turn_id: a,
    message: "Still going",
    history: ["Calling an agent", "Still going"],
  });
  assert.deepEqual(kinds(), ["tool"]);
});

test("after suspendForReauth the old turn is no longer awaited", async () => {
  await send("q");
  const handlers = stream();
  chatStore.suspendForReauth();
  assert.equal(readState().awaiting, false);
  const looked = recordLookups();
  handlers.onOpen(); // a late reconnect of the old stream
  await tick();
  assert.deepEqual(looked, []);
  assert.deepEqual(kinds(), []);
});

// Review TECH-4: approvals are no longer chat's. endSession() disconnects and clears them
// for a re-auth and a logout alike (src/app/endSession.test.ts), and LayoutApp connects them.

test("after clear (logout) the old turn is no longer awaited", async () => {
  const id = await send("q");
  const handlers = stream();
  chatStore.clear();
  handlers.onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
  handlers.onOpen();
  await tick();
  assert.deepEqual(kinds(), []);
  assert.equal(readState().awaiting, false);
});

test("a stopped turn that paused at a form adds no form; the next message is sent as usual", async () => {
  const id = await send("q");
  chatStore.stop();
  stream().onTurnDone({
    type: "turn_done",
    turn_id: id,
    response: {
      turn_id: id,
      status: "needs_info",
      message: "Which material?",
      followup_questions: [{ id: "m", label: "Material", input_type: "text", required: true }],
    },
  });
  sends[0].reply.resolve({ turn_id: id, status: "needs_info", message: "Which material?" });
  await tick();
  assert.deepEqual(kinds(), ["user:q"]);

  await send("steel");
  assert.equal(sends.length, 2);
  assert.equal(sends[1].body.query, "steel");
});

/* --- a turn that ends refreshes the conversation list (Q6) --------------------------- */

/** Send `text`, answer its POST, wait for the reply to land, then for the list to go idle.
 * Returns the list's fetch count. `settle()` starts its refetch before the reply shows, so
 * the idle wait covers it. */
async function settleByPost(text: string): Promise<number> {
  const id = await send(text);
  sends.at(-1)!.reply.resolve(answer(id, `re ${text}`));
  await vi.waitFor(() => assert.ok(kinds().includes(`assistant:re ${text}`), "the reply landed"));
  return settledListFetches(0);
}

test("with the stream closed for good, a turn settled by its POST reply refetches the list once", async () => {
  const dead = await killStream();
  await watchList();
  assert.equal(await settleByPost("q"), 2, "one refetch, with no stream event");
  assert.deepEqual(kinds(), ["error", "user:q", "assistant:re q"]);
  assert.deepEqual(FakeEventSource.all, [dead], "no source was reopened");
});

test.each([
  ["reads done", (id: string) => ({ turn_id: id, state: "done", response: answer(id, "a") }), "assistant:a"],
  [
    "reads 404",
    () => {
      throw new ApiError(404, "No such turn.");
    },
    "error",
  ],
] as const)("a turn settled by a lookup that %s refetches the list once", async (_name, lookup, last) => {
  await watchList();
  const id = await send("q");
  getTurn = async () => lookup(id);
  sends[0].reply.reject(new TypeError("Failed to fetch"));
  assert.equal(await settledListFetches(2), 2);
  assert.deepEqual(kinds(), ["user:q", last]);
});

test("a turn that settles while another conversation is on screen refetches the list once", async () => {
  await watchList();
  const id = await send("q");
  await chatStore.loadConversation("conv-B");
  const before = await settledListFetches(2); // the resume refreshes the list too
  sends[0].reply.resolve(answer(id, "a"));
  assert.equal(await settledListFetches(before + 1), before + 1);
  assert.deepEqual(kinds(), [], "the reply stays with conv-A");
});

test("a stopped turn's late POST reply does not refetch the list", async () => {
  await watchList();
  const id = await send("q");
  chatStore.stop();
  sends[0].reply.resolve(answer(id, "late"));
  // The next turn's own refetch is the only one: the late reply added none before it.
  assert.equal(await settleByPost("q2"), 2);
  assert.deepEqual(kinds(), ["user:q", "user:q2", "assistant:re q2"]);
});

test.each([
  ["a duplicate turn_done after the POST settled the turn", (id: string) => id],
  ["another tab's turn_done", () => "other-tab-turn"],
] as const)("%s refetches the list only through the stream rule", async (_name, turnOf) => {
  await watchList();
  const before = await settleByPost("q");
  assert.equal(before, 2);
  const turnId = turnOf(sends[0].body.turn_id!);
  stream().onTurnDone({ type: "turn_done", turn_id: turnId, response: answer(turnId, "x") });
  // The bridge's turn_done rule refetches once; settle() adds nothing for a turn it no
  // longer awaits. Then one more turn by POST, whose single refetch must be the last.
  assert.equal(await settleByPost("q2"), before + 2);
  assert.deepEqual(kinds(), ["user:q", "assistant:re q", "user:q2", "assistant:re q2"]);
});

// Review TECH-1: a turn that turn_done settles is refreshed by the bridge's turn_done rule
// alone, so settle() adds no second refetch for it; every other way a turn settles still
// refreshes the list, because its turn_done may never reach this tab.

test("a turn settled by turn_done refetches the conversation list once", async () => {
  await watchList();
  const id = await send("q");
  stream().onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
  assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
  assert.equal(await settledListFetches(2), 2, "one refetch, from the bridge's rule");

  sends[0].reply.resolve(answer(id, "a")); // the second copy settles nothing
  // The next turn's own refetch is the only one after it: the late POST reply added none.
  assert.equal(await settleByPost("q2"), 3);
  assert.deepEqual(kinds(), ["user:q", "assistant:a", "user:q2", "assistant:re q2"]);
});

test("a turn settled by its POST reply refetches the conversation list, with the stream live", async () => {
  await watchList();
  assert.equal(openSources().length, 1, "the stream is open");
  assert.equal(await settleByPost("q"), 2, "one refetch, with no turn_done");
  assert.deepEqual(kinds(), ["user:q", "assistant:re q"]);
});

test("a turn settled by a lookup with the stream closed for good refetches the conversation list", async () => {
  const dead = await killStream();
  await watchList();
  const id = await send("q");
  getTurn = async () => ({ turn_id: id, state: "done", response: answer(id, "a") });
  sends[0].reply.reject(new TypeError("Failed to fetch"));
  await vi.waitFor(() => assert.deepEqual(kinds(), ["error", "user:q", "assistant:a"]));
  assert.equal(await settledListFetches(2), 2);
  assert.deepEqual(FakeEventSource.all, [dead], "no source was reopened");
});

describe("send during bootstrap", () => {
  const SESSIONS = "POST /api/sessions";
  const upload = { upload_id: "u-1", name: "status.png", mime_type: "image/png", size_bytes: 147456 };

  /** Drop beforeEach's session and start a bootstrap whose createSession the backend holds,
   * answered as `conversationId`. Later rebinds are not held. */
  async function holdBootstrap(conversationId = "conv-A") {
    chatStore.clear();
    server.sessionIds.push(conversationId);
    server.hold = true;
    const boot = chatStore.bootstrap();
    const [create] = await heldRebinds(1);
    assert.equal(create.call, SESSIONS);
    server.hold = false;
    return { create, boot };
  }

  /** Drop beforeEach's session, save conv-A as this tab's open conversation, and start a
   * bootstrap whose resume of it the backend holds. afterEach's clear() removes the saved id. */
  async function holdResume() {
    chatStore.clear();
    sessionStorage.setItem("prometheus.openConversationId", "conv-A");
    server.hold = true;
    const boot = chatStore.bootstrap();
    const [resume] = await heldRebinds(1);
    assert.equal(resume.call, "POST /api/conversations/conv-A/resume");
    server.hold = false;
    return { resume, boot };
  }

  /** How many sessions were created since the log was `from` long. */
  const sessionsCreated = (from: number) => server.calls.slice(from).filter((c) => c === SESSIONS).length;

  /** Wait for the one POST of the send, check its query, and return its turn id. */
  async function postedOnce(query: string): Promise<string> {
    await vi.waitFor(() => assert.equal(sends.length, 1));
    assert.equal(sends[0].body.query, query);
    const id = sends[0].body.turn_id;
    assert.ok(id, "the POST carries a turn id");
    return id;
  }

  /** Answer the send's POST and wait for its reply to show. */
  async function replyWith(id: string, text: string): Promise<void> {
    sends[0].reply.resolve(answer(id, text));
    await vi.waitFor(() => assert.ok(kinds().includes(`assistant:${text}`)));
    assert.equal(readState().awaiting, false);
  }

  const uploadStatuses = () =>
    ((items()[0] as { uploads?: { status: string }[] }).uploads ?? []).map((line) => line.status);

  test("a send made while bootstrap creates the session posts once into it", async () => {
    const before = FakeEventSource.all.length;
    const { create, boot } = await holdBootstrap();
    void chatStore.sendTurn("q");
    assert.equal(sends.length, 0, "nothing is sent before the session exists");
    assert.equal(readState().awaiting, true, "the waiting send shows as awaiting");
    assert.deepEqual(kinds(), ["user:q"]);
    assert.equal(openSources().length, 0, "no stream is open while the bootstrap binds");

    await chatStore.sendTurn("q2");
    assert.deepEqual(kinds(), ["user:q"], "a second send while waiting adds no bubble");

    create.answer();
    await boot;
    const id = await postedOnce("q");
    assert.equal(readState().conversationId, "conv-A");
    assert.deepEqual(sourcesSince(before), [["conv-A", false]], "one stream, bound to conv-A");

    await replyWith(id, "a");
    assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
  });

  test("a send made while bootstrap resumes a saved conversation posts once into it, after the transcript", async () => {
    const from = server.calls.length;
    const { resume, boot } = await holdResume();
    void chatStore.sendTurn("q");
    assert.equal(sends.length, 0, "nothing is sent before the resume lands");
    assert.equal(readState().awaiting, true, "the waiting send shows as awaiting");

    const turn = { timestamp: "2026-12-01T10:00:00Z", artifact_ids: [], uploads: [] };
    server.transcripts.set("conv-A", [
      { role: "user", content: "past q", ...turn },
      { role: "assistant", content: "past a", ...turn },
    ]);
    resume.answer();
    await boot;
    const id = await postedOnce("q");
    assert.equal(readState().conversationId, "conv-A");
    assert.equal(sessionsCreated(from), 0, "a resume creates no session");
    assert.deepEqual(
      kinds(),
      ["user:past q", "assistant:past a", "user:q"],
      "the bubble stays after the transcript",
    );

    await replyWith(id, "a");
    assert.deepEqual(kinds(), ["user:past q", "assistant:past a", "user:q", "assistant:a"]);
  });

  test("a saved id that reads 404 waits for the new session", async () => {
    chatStore.clear();
    sessionStorage.setItem("prometheus.openConversationId", "conv-A");
    server.missing.add("conv-A");
    server.sessionIds.push("conv-new");
    const from = server.calls.length;
    server.hold = true;
    const boot = chatStore.bootstrap();
    const [create] = await heldRebinds(1);
    server.hold = false;
    assert.deepEqual(
      server.calls.slice(from).filter((c) => c.startsWith("POST")),
      ["POST /api/conversations/conv-A/resume", SESSIONS],
      "the 404 falls through to a new session",
    );
    assert.equal(sessionsCreated(from), 1);
    void chatStore.sendTurn("q");
    assert.equal(sends.length, 0, "nothing is sent before the new session exists");
    assert.equal(readState().awaiting, true, "the waiting send shows as awaiting");

    create.answer();
    await boot;
    const id = await postedOnce("q");
    assert.equal(readState().conversationId, "conv-new");
    assert.deepEqual(kinds(), ["user:q"], "no error item, and the bubble is last");

    await replyWith(id, "a");
    assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
  });

  test("a send that waited for a failed bootstrap posts nothing and shows both errors", async () => {
    const { create, boot } = await holdBootstrap();
    const sent = chatStore.sendTurn("q", [upload]);
    assert.equal(readState().awaiting, true, "the send waits for the bootstrap");

    create.fail(); // the backend answers 503 "Session store unavailable"
    await boot;
    await sent;
    assert.equal(sends.length, 0, "nothing is sent without a conversation");
    assert.deepEqual(kinds(), ["user:q", "error", "error"]);
    assert.equal(items()[1].text, "Session store unavailable", "bootstrap's own error comes first");
    assert.equal(items().at(-1)?.text, "Error communicating with agent: no conversation is open yet.");
    assert.equal(readState().awaiting, false);
    assert.deepEqual(uploadStatuses(), ["unknown"], "the upload line settles to unknown");
  });

  test.each([
    { end: "suspendForReauth", cancel: () => chatStore.suspendForReauth() },
    { end: "clear", cancel: () => chatStore.clear() },
  ])("$end during the wait posts nothing, from that bootstrap or the next", async ({ cancel }) => {
    const { create, boot } = await holdBootstrap();
    const sent = chatStore.sendTurn("q");
    assert.equal(readState().awaiting, true, "the send waits for the bootstrap");

    cancel();
    create.answer();
    await boot;
    await sent;

    server.sessionIds.push("conv-B");
    await chatStore.bootstrap();
    assert.equal(readState().conversationId, "conv-B", "the next bootstrap opened its session");
    assert.equal(sends.length, 0, "the cancelled send is not posted");
    assert.equal(readState().awaiting, false);
    assert.deepEqual(kinds(), []);

    await send("q2");
    assert.equal(sends.length, 1);
    assert.equal(sends[0].body.query, "q2");
  });

  /** Record the conversation on screen at each POST: the body carries no conversation id,
   * because the server posts into the conversation its session has bound. */
  function recordPostConversations(): (string | null)[] {
    const postedInto: (string | null)[] = [];
    const sendMessage = g.__chatTestApi.sendMessage;
    g.__chatTestApi.sendMessage = (body) => {
      postedInto.push(readState().conversationId as string | null);
      return sendMessage(body);
    };
    return postedInto;
  }

  test("a send after re-auth waits for the new session", async () => {
    assert.equal(readState().conversationId, "conv-A", "beforeEach's bootstrap opened and saved conv-A");
    chatStore.suspendForReauth();
    server.missing.add("conv-A");
    server.sessionIds.push("conv-new");
    const postedInto = recordPostConversations();
    const from = server.calls.length;
    server.hold = true;
    const boot = chatStore.bootstrap();
    const [create] = await heldRebinds(1);
    server.hold = false;
    assert.equal(create.call, SESSIONS);
    assert.equal(sessionsCreated(from), 1, "the saved id read 404, so bootstrap creates a new session");
    assert.equal(readState().resumingConversationId, null);

    void chatStore.sendTurn("q");
    assert.equal(sends.length, 0, "nothing is sent into the conversation from before the re-auth");
    assert.equal(readState().awaiting, true, "the waiting send shows as awaiting");

    create.answer();
    await boot;
    const id = await postedOnce("q");
    assert.equal(readState().conversationId, "conv-new");
    assert.deepEqual(postedInto, ["conv-new"], "the POST goes into the new session's conversation");

    await replyWith(id, "a");
    assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
  });

  test("a send in a sidebar conversation opened during bootstrap posts into it", async () => {
    const { create, boot } = await holdBootstrap();
    await chatStore.loadConversation("conv-B");
    const postedInto = recordPostConversations();
    void chatStore.sendTurn("q");

    create.answer();
    await boot;
    const id = await postedOnce("q");
    assert.equal(readState().conversationId, "conv-B", "the sidebar conversation stays open");
    assert.deepEqual(postedInto, ["conv-B"], "the POST goes into the sidebar conversation");

    await replyWith(id, "a");
    assert.deepEqual(kinds(), ["user:q", "assistant:a"]);
  });

  test("Stop during the wait keeps the bubble, settles its upload and posts nothing", async () => {
    const { create, boot } = await holdBootstrap();
    void chatStore.sendTurn("q", [upload]);
    assert.equal(readState().awaiting, true, "the send waits for the bootstrap");

    chatStore.stop();
    assert.equal(readState().awaiting, false, "Stop ends the wait at once");
    assert.deepEqual(kinds(), ["user:q"], "the bubble stays");
    assert.deepEqual(uploadStatuses(), ["unknown"], "the upload line settles to unknown");

    create.answer();
    await boot;
    assert.equal(readState().conversationId, "conv-A", "the bootstrap still opened its session");
    assert.equal(sends.length, 0, "the stopped send is not posted");
  });

  test("Stop during the wait of a text-only send ends the wait and posts nothing", async () => {
    const { create, boot } = await holdBootstrap();
    void chatStore.sendTurn("q");
    assert.equal(readState().awaiting, true, "the send waits for the bootstrap");

    chatStore.stop();
    assert.equal(readState().awaiting, false, "Stop ends the wait at once");
    assert.deepEqual(kinds(), ["user:q"], "the bubble stays");

    create.answer();
    await boot;
    assert.equal(readState().conversationId, "conv-A", "the bootstrap still opened its session");
    assert.equal(sends.length, 0, "the stopped send is not posted");
  });

  test.each([
    { end: "loadConversation", opened: "conv-B", navigate: () => chatStore.loadConversation("conv-B") },
    { end: "reset", opened: "conv-new", navigate: () => chatStore.reset() },
  ])("$end during the wait posts nothing into the conversation it opens", async ({ opened, navigate }) => {
    const { create, boot } = await holdBootstrap();
    void chatStore.sendTurn("q", [upload]);
    assert.equal(readState().awaiting, true, "the send waits for the bootstrap");

    // New chat creates its own session; the held one stays the bootstrap's.
    server.sessionIds.push("conv-new");
    await navigate();
    create.answer();
    await boot;
    assert.equal(readState().conversationId, opened);
    assert.equal(sends.length, 0, "the cancelled send is not posted");
    assert.ok(!kinds().includes("user:q"), `the open conversation holds no user:q: ${kinds().join(", ")}`);
  });
});

/* --- a superseded bootstrap, and connect() twice ------------------------------------ */

test("a bootstrap's resume that reads 404 after a re-auth superseded it changes nothing", async () => {
  assert.equal(sessionStorage.getItem("prometheus.openConversationId"), "conv-A", "beforeEach saved conv-A");
  chatStore.suspendForReauth();
  server.hold = true;
  const stale = chatStore.bootstrap();
  const [staleResume] = await heldRebinds(1);
  assert.equal(staleResume.call, "POST /api/conversations/conv-A/resume");
  server.hold = false;

  // The re-auth again, then the sign-in's own bootstrap, which resumes conv-A.
  chatStore.suspendForReauth();
  await chatStore.bootstrap();
  assert.equal(readState().conversationId, "conv-A");
  assert.equal(readState().ready, true);
  const from = server.calls.length;

  staleResume.fail(404);
  await stale;
  assert.deepEqual(server.calls.slice(from), [], "the stale bootstrap creates no session");
  assert.equal(
    sessionStorage.getItem("prometheus.openConversationId"),
    "conv-A",
    "the stale 404 does not drop the saved conversation",
  );
  assert.equal(readState().conversationId, "conv-A");
  assert.equal(readState().ready, true);
  assert.equal(readState().resumingConversationId, null);
  assert.deepEqual(kinds(), [], "no error item");
});

test("a reload whose resume fails with a 5xx keeps the saved conversation and creates no session", async () => {
  chatStore.clear();
  sessionStorage.setItem("prometheus.openConversationId", "conv-A");
  server.hold = true;
  const boot = chatStore.bootstrap();
  const [resume] = await heldRebinds(1);
  assert.equal(resume.call, "POST /api/conversations/conv-A/resume");
  server.hold = false;
  const from = server.calls.length;

  resume.fail(503);
  await boot;
  assert.deepEqual(server.calls.slice(from), [], "a transient failure forks no new conversation");
  assert.equal(
    sessionStorage.getItem("prometheus.openConversationId"),
    "conv-A",
    "the saved id stays for the next attempt",
  );
  assert.deepEqual(kinds(), ["error"]);
  assert.equal(items()[0].text, "Session store unavailable");
  assert.equal(readState().ready, true);
  assert.equal(readState().resumingConversationId, null, "the resume marker is dropped");
});

test.each([
  ["a 500 with a detail shows the backend's message", 500, "Conversation store failed"],
  ["a proxy's error page with no detail shows its status", 502, "Request failed (502)"],
] as const)(
  "reopening another conversation that fails: %s, and the stream opens again",
  async (_n, status, text) => {
    server.hold = true;
    const opening = chatStore.loadConversation("conv-B");
    const [resume] = await heldRebinds(1);
    assert.equal(resume.call, "POST /api/conversations/conv-B/resume");
    server.hold = false;
    assert.equal(openSources().length, 0, "the stream is closed while the resume is out");

    resume.fail(status);
    await opening;
    assert.deepEqual(kinds(), ["error"]);
    assert.equal(items()[0].text, text);
    assert.equal(readState().conversationId, "conv-A", "the open conversation is unchanged");
    assert.equal(readState().resumingConversationId, null);
    assert.equal(openSources().length, 1, "exactly one live source afterwards");
    assert.equal(sends.length, 0, "nothing is posted");
  },
);

test("connect() twice subscribes chat once: a task's progress step gets each event once", async () => {
  chatStore.connect(); // beforeEach connected already
  g.__chatTestApi.sendMessage = async (body) => ({
    turn_id: (body as ChatMessageRequest).turn_id,
    status: "backgrounded",
    task_id: "task-1",
    message: "Running in the background",
  });
  await chatStore.sendTurn("long job");
  openSource().emit("task_progress", { type: "task_progress", task_id: "task-1", message: "step 1" });
  const tool = items().find((it) => it.kind === "tool") as { name?: string; history?: string[] };
  assert.equal(tool.name, "step 1");
  assert.deepEqual(tool.history, ["step 1"], "the event reached chat once");
});

test("disconnect() after connect() twice stops every stream event reaching chat", async () => {
  chatStore.connect();
  const id = await send("q");
  chatStore.disconnect();
  stream().onTurnDone({ type: "turn_done", turn_id: id, response: answer(id, "a") });
  stream().onStatus({ type: "status", turn_id: id, message: "Calling an agent" });
  assert.deepEqual(kinds(), ["user:q"], "no reply and no progress step");
  assert.equal(readState().awaiting, true, "the turn still waits for its POST");
});

/* --- the stream-error probe belongs to the session it was sent in (Review SEC-3) ------ */

/** Close the stream for good with `me()` held, as a 401 or a proxy 5xx does: the store
 * probes the session. Returns the held probe's answer. */
async function closeStreamWithHeldProbe(): Promise<ReturnType<typeof deferred<unknown>>> {
  const probe = deferred<unknown>();
  let probes = 0;
  g.__chatTestApi.me = () => {
    probes += 1;
    return probe.promise;
  };
  const source = openSource();
  source.readyState = FakeEventSource.CLOSED;
  source.emit("error");
  await vi.waitFor(() => assert.equal(probes, 1, "the closed stream probes the session"));
  return probe;
}

test("a stream-error probe that reads 401 marks this session's auth lost", async () => {
  const probe = await closeStreamWithHeldProbe();
  probe.reject(new ApiError(401, "Not authenticated"));
  await vi.waitFor(() => assert.equal(readState().authLost, true));
  assert.deepEqual(kinds(), []);
});

test.each([
  ["clear (logout)", "logout"],
  ["suspendForReauth (lost session)", "lost"],
] as const)(
  "a stream-error probe from before a sign-out does not mark the next session's auth lost: %s",
  async (_name, how) => {
    const probe = await closeStreamWithHeldProbe();
    // As endSession() and the next sign-in do: chat.clear() or suspendForReauth(), then a
    // bootstrap with the stream restarted.
    await signInAgain(how);
    assert.equal(readState().ready, true);

    probe.reject(new ApiError(401, "Not authenticated"));
    // The next probe's verdict is the only one that may count: wait for a fresh one's to land.
    const fresh = await closeStreamWithHeldProbe();
    fresh.resolve({ identifier: "user-b", role: "user", provider: "local" });
    await vi.waitFor(() => assert.deepEqual(kinds(), ["error"], "the fresh probe's verdict"));
    assert.equal(readState().authLost, false, "the stale 401 changed nothing");
  },
);

test.each([
  ["clear (logout)", "logout"],
  ["suspendForReauth (lost session)", "lost"],
] as const)(
  "a stream-error probe from before a sign-out that finds a live session adds no error to the next: %s",
  async (_name, how) => {
    const probe = await closeStreamWithHeldProbe();
    await signInAgain(how);

    probe.resolve({ identifier: "user-a", role: "user", provider: "local" });
    // A fresh probe that reads 401 lands after the stale one: only its verdict shows.
    const fresh = await closeStreamWithHeldProbe();
    fresh.reject(new ApiError(401, "Not authenticated"));
    await vi.waitFor(() => assert.equal(readState().authLost, true, "the fresh probe's verdict"));
    assert.deepEqual(kinds(), [], "no 'Live updates stopped' error from the stale probe");
  },
);
