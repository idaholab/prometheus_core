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
import { baseApi } from "@/lib/api/baseApi";
import { appStore } from "@/lib/api/store";
import { eventStream } from "@/lib/api/stream";
import type { ConfigResponse, ConversationDetailResponse, SessionResponse } from "@/lib/api/types";
import { chatStore, useChatState as tapChatState } from "./chat.ts";

/* The real chat store and the app's real RTK Query store. `fetch` answers the config,
 * session and resume requests; the API client (`sendMessage`, `getTurn`, `me`), the SSE
 * client and React are stubbed. Each test sets the client calls it needs on
 * globalThis.__chatTestApi; the React stub leaves the store's getSnapshot on
 * globalThis.__chatTestTap. */
vi.mock("react", () => ({
  useSyncExternalStore: (_sub: unknown, get: () => unknown) => {
    (globalThis as Record<string, unknown>).__chatTestTap = get;
    return get();
  },
}));
vi.mock("@/lib/api/events", () => ({ openEventStream: () => () => {} }));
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

type Api = Record<string, (...a: unknown[]) => Promise<unknown>>;
const g = globalThis as unknown as {
  __chatTestApi: Api;
  __chatTestTap: () => Record<string, unknown>;
  sessionStorage: unknown;
};

tapChatState(); // not a render: the stubbed hook hands back the store's getSnapshot
const readState = () => g.__chatTestTap();

const fetchMock = vi.fn<typeof fetch>();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Answer each request by its "METHOD /path"; a request with no route fails as unreachable. */
function serve(routes: Record<string, () => Response | Promise<Response>>): void {
  fetchMock.mockImplementation(async (input) => {
    const request = input as Request;
    const call = `${request.method} ${new URL(request.url).pathname}`;
    const route = routes[call];
    if (!route) throw new TypeError(`no route for ${call}`);
    return route();
  });
}

/** "METHOD /path" of every request, in order. */
function calls(): string[] {
  return fetchMock.mock.calls.map(([input]) => {
    const request = input as Request;
    return `${request.method} ${new URL(request.url).pathname}`;
  });
}

const CONFIG = "GET /api/config";
const SESSIONS = "POST /api/sessions";
const resume = (id: string) => `POST /api/conversations/${id}/resume`;

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
// The stores and the stream are module singletons, and the cache would keep the config.
afterEach(() => {
  chatStore.clear();
  eventStream.stop();
  appStore.dispatch(baseApi.util.resetApiState());
  vi.unstubAllGlobals();
});

function installStorage(openId: string | null): void {
  const backing = new Map<string, string>();
  if (openId) backing.set("prometheus.openConversationId", openId);
  g.sessionStorage = {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => void backing.set(k, v),
    removeItem: (k: string) => void backing.delete(k),
  };
}
const storedOpenId = () =>
  (g.sessionStorage as { getItem: (k: string) => string | null }).getItem("prometheus.openConversationId");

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
  messages: [
    { role: "user", content: "hi", timestamp: "2026-01-02T03:04:05Z", artifact_ids: [], uploads: [] },
  ],
  artifacts: [],
});

test("a resume that lands after suspendForReauth() leaves the store unready, so sign-in resumes again", async () => {
  installStorage("conv-A");
  const stale = deferred<Response>();
  let resumeCalls = 0;
  serve({
    [CONFIG]: () => json(config),
    [resume("conv-A")]: () => {
      resumeCalls += 1;
      return resumeCalls === 1 ? stale.promise : json(detail("conv-A"));
    },
    [SESSIONS]: () => json(session("conv-new")),
  });

  const boot = chatStore.bootstrap("p");
  await tick();
  chatStore.suspendForReauth();
  stale.resolve(json(detail("conv-A")));
  await boot;
  assert.equal(readState().ready, false);

  await chatStore.bootstrap("p");
  assert.equal(resumeCalls, 2);
  assert.equal(readState().ready, true);
  assert.equal(readState().conversationId, "conv-A");
});

test("a resume that fails after suspendForReauth() adds no error and leaves the store unready", async () => {
  installStorage("conv-A");
  const stale = deferred<Response>();
  serve({
    [CONFIG]: () => json(config),
    [resume("conv-A")]: () => stale.promise,
    [SESSIONS]: () => json(session("conv-new")),
  });

  const boot = chatStore.bootstrap("p");
  await tick();
  chatStore.suspendForReauth();
  stale.resolve(json({ detail: "Not authenticated" }, 401));
  await boot;

  assert.equal(readState().ready, false);
  assert.deepEqual(readState().items, []);
});

test("a bootstrap createSession superseded by a sidebar click does not take the conversation", async () => {
  installStorage(null);
  const create = deferred<Response>();
  serve({
    [CONFIG]: () => json(config),
    [SESSIONS]: () => create.promise,
    [resume("conv-B")]: () => json(detail("conv-B")),
  });

  const boot = chatStore.bootstrap("p");
  await tick();
  await chatStore.loadConversation("conv-B");
  create.resolve(json(session("conv-new")));
  await boot;

  assert.equal(readState().ready, true);
  assert.equal(readState().conversationId, "conv-B");
});

test("a reload shows the resume marker during getConfig() and drops it when getConfig() fails", async () => {
  installStorage("conv-A");
  const configReply = deferred<Response>();
  serve({ [CONFIG]: () => configReply.promise });

  const boot = chatStore.bootstrap("p");
  assert.equal(readState().resumingConversationId, "conv-A");
  configReply.reject(new TypeError("Failed to fetch"));
  await boot;

  assert.equal(readState().resumingConversationId, null);
  assert.equal(readState().ready, true);
  assert.deepEqual(calls(), [CONFIG], "no session request after a failed config");
});

test("a reload whose saved conversation is gone (resume 404) starts a clean chat", async () => {
  installStorage("conv-A");
  serve({
    [CONFIG]: () => json(config),
    [resume("conv-A")]: () => json({ detail: "Conversation not found" }, 404),
    [SESSIONS]: () => json(session("conv-new")),
  });

  await chatStore.bootstrap("p");

  assert.deepEqual(calls(), [CONFIG, resume("conv-A"), SESSIONS]);
  assert.equal(readState().ready, true);
  assert.equal(readState().conversationId, "conv-new");
  assert.equal(readState().resumingConversationId, null);
  assert.deepEqual(readState().items, [], "no error and no old transcript");
  assert.equal(storedOpenId(), "conv-new");
});

test("a needs_info turn keeps the artifacts produced before it paused at the form", async () => {
  installStorage(null);
  const png = { artifact_id: "a1", name: "status.png", mime_type: "image/png", render_hint: "image" };
  serve({ [CONFIG]: () => json(config), [SESSIONS]: () => json(session("conv-new")) });
  g.__chatTestApi = {
    sendMessage: async () => ({
      turn_id: "t1",
      status: "needs_info",
      message: "### Gate 2\n\nApprove?",
      followup_questions: [{ id: "gate_action", label: "Decision?", input_type: "select", required: true }],
      artifacts: [png],
    }),
  };

  await chatStore.bootstrap("p");
  await chatStore.sendTurn("run it");

  const items = readState().items as Array<Record<string, unknown>>;
  const ni = items.find((it) => it.kind === "needs_info");
  assert.ok(ni, "a needs_info item is rendered");
  assert.deepEqual(ni.artifacts, [png]);
});

test("a needs_info turn with no questions still shows its artifacts, as a plain reply", async () => {
  installStorage(null);
  const png = { artifact_id: "a1", name: "status.png", mime_type: "image/png", render_hint: "image" };
  serve({ [CONFIG]: () => json(config), [SESSIONS]: () => json(session("conv-new")) });
  g.__chatTestApi = {
    sendMessage: async () => ({
      turn_id: "t1",
      status: "needs_info",
      message: "Here's the status.",
      followup_questions: [],
      artifacts: [png],
    }),
  };

  await chatStore.bootstrap("p");
  await chatStore.sendTurn("run it");

  const items = readState().items as Array<Record<string, unknown>>;
  assert.equal(
    items.find((it) => it.kind === "needs_info"),
    undefined,
    "no empty form",
  );
  const reply = items.find((it) => it.kind === "assistant");
  assert.ok(reply, "the message renders as an assistant reply");
  assert.deepEqual(reply.artifacts, [png]);
});
