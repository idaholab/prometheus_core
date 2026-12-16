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

/* Chat's RTK Query endpoints: each sends the backend's method, path and body, rename
 * and delete change the cached list at once and put it back when the request fails,
 * and session setup refetches the list. `fetch` is stubbed; the store is real. */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createAppStore, type AppStore } from "@/lib/api/store";
import type { ConversationHistoryResponse } from "@/lib/api/types";
import { chatApi } from "./chatApi.ts";

const fetchMock = vi.fn<typeof fetch>();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Answer each request by its "METHOD /path?query". */
function serve(reply: (call: string) => Response | Promise<Response>) {
  fetchMock.mockImplementation((input) => {
    const request = input as Request;
    const url = new URL(request.url);
    return Promise.resolve(reply(`${request.method} ${url.pathname}${url.search}`));
  });
}

/** "METHOD /path?query" of every request, in order. */
function calls(): string[] {
  return fetchMock.mock.calls.map(([input]) => {
    const request = input as Request;
    const url = new URL(request.url);
    return `${request.method} ${url.pathname}${url.search}`;
  });
}

function requestAt(index: number): Request {
  return fetchMock.mock.calls[index][0] as Request;
}

/** A reply that stays open until the test sends it. */
function heldOpen() {
  let send: (response: Response) => void = () => {};
  const response = new Promise<Response>((resolve) => {
    send = resolve;
  });
  return { response, send };
}

const RECENT = "GET /api/conversations/recent?limit=20";

const recent: ConversationHistoryResponse = {
  available: true,
  conversations: [
    {
      conversation_id: "c1",
      title: "Old title",
      query: "mesh the bracket",
      status: "completed",
      timestamp: "2026-01-02T03:04:05Z",
      pending: false,
    },
    {
      conversation_id: "c2",
      title: "Another chat",
      query: "plot the run",
      status: "completed",
      timestamp: "2026-01-01T03:04:05Z",
      pending: false,
    },
  ],
};

function cachedList(store: AppStore) {
  return chatApi.endpoints.getRecentConversations.select()(store.getState()).data;
}

function titleOf(store: AppStore, id: string) {
  return cachedList(store)?.conversations.find((c) => c.conversation_id === id)?.title;
}

/** Load the list into `store`'s cache and keep it subscribed, as the sidebar does.
 * Returns the unsubscribe (the subscription itself is a thenable, which `await` would unwrap). */
async function loadList(store: AppStore): Promise<() => void> {
  const list = store.dispatch(chatApi.endpoints.getRecentConversations.initiate());
  await list;
  expect(cachedList(store)).toEqual(recent);
  return list.unsubscribe;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("endpoints send the backend's method, path and body", () => {
  const cases: [string, (store: AppStore) => unknown, string, unknown?][] = [
    ["get the config", (s) => s.dispatch(chatApi.endpoints.getConfig.initiate()), "GET /api/config"],
    ["list the commands", (s) => s.dispatch(chatApi.endpoints.listCommands.initiate()), "GET /api/commands"],
    [
      "list recent conversations",
      (s) => s.dispatch(chatApi.endpoints.getRecentConversations.initiate()),
      RECENT,
    ],
    [
      "create a session with a profile",
      (s) => s.dispatch(chatApi.endpoints.createSession.initiate({ profile: "Beginner Chat", bindSeq: 7 })),
      "POST /api/sessions",
      { profile: "Beginner Chat", bind_seq: 7 },
    ],
    [
      "create a session without a profile",
      (s) => s.dispatch(chatApi.endpoints.createSession.initiate({ bindSeq: 7 })),
      "POST /api/sessions",
      { bind_seq: 7 },
    ],
    [
      "resume a conversation",
      (s) => s.dispatch(chatApi.endpoints.resumeConversation.initiate({ id: "c 1", bindSeq: 8 })),
      "POST /api/conversations/c%201/resume",
      { bind_seq: 8 },
    ],
    [
      "rename a conversation",
      (s) => s.dispatch(chatApi.endpoints.renameConversation.initiate({ id: "c 1", title: "New title" })),
      "PATCH /api/conversations/c%201",
      { title: "New title" },
    ],
    [
      "delete a conversation",
      (s) => s.dispatch(chatApi.endpoints.deleteConversation.initiate("c 1")),
      "DELETE /api/conversations/c%201",
    ],
  ];

  test.each(cases)("%s", async (_name, run, expected, body) => {
    serve(() => json({}));
    await run(createAppStore());
    expect(calls()[0]).toBe(expected);
    if (body !== undefined) expect(await requestAt(0).json()).toEqual(body);
  });

  test("upload a file sends it as the multipart field `file`", async () => {
    serve(() => json({ upload_id: "u-1", name: "part.stl", mime_type: "model/stl", size_bytes: 10 }));
    const file = new File(["solid part"], "part.stl", { type: "model/stl" });

    const result = await createAppStore().dispatch(chatApi.endpoints.uploadFile.initiate(file)).unwrap();

    expect(result.upload_id).toBe("u-1");
    expect(calls()).toEqual(["POST /api/uploads"]);
    const request = requestAt(0);
    expect(request.headers.get("content-type")).toMatch(/^multipart\/form-data; boundary=/);
    // Read as text, not request.formData(), which differs across Node versions.
    const multipart = await request.text();
    expect(multipart).toContain('Content-Disposition: form-data; name="file"; filename="part.stl"');
    expect(multipart).toContain("Content-Type: model/stl\r\n\r\nsolid part\r\n");
  });
});

describe("rename changes the cached list at once", () => {
  test("a rename still in flight already shows the new title", async () => {
    const store = createAppStore();
    const patch = heldOpen();
    serve((call) => (call === RECENT ? json(recent) : patch.response));
    const unsubscribe = await loadList(store);

    const rename = store.dispatch(
      chatApi.endpoints.renameConversation.initiate({ id: "c1", title: "New title" }),
    );
    await vi.waitFor(() => expect(calls()).toContain("PATCH /api/conversations/c1"));

    expect(titleOf(store, "c1")).toBe("New title");
    expect(titleOf(store, "c2")).toBe("Another chat");

    patch.send(json({ ...recent.conversations[0], title: "New title" }));
    await rename;
    unsubscribe();
  });

  test("a rename of a conversation not in the list leaves the list as it is and still refetches it", async () => {
    const store = createAppStore();
    const patch = heldOpen();
    serve((call) => (call === RECENT ? json(recent) : patch.response));
    const unsubscribe = await loadList(store);

    const rename = store.dispatch(
      chatApi.endpoints.renameConversation.initiate({ id: "c-missing", title: "New title" }),
    );
    await vi.waitFor(() => expect(calls()).toEqual([RECENT, "PATCH /api/conversations/c-missing"]));

    expect(await requestAt(1).json()).toEqual({ title: "New title" });
    expect(cachedList(store)).toEqual(recent);

    patch.send(json({ ...recent.conversations[0], conversation_id: "c-missing", title: "New title" }));
    await rename;
    await vi.waitFor(() => expect(calls()).toEqual([RECENT, "PATCH /api/conversations/c-missing", RECENT]));
    unsubscribe();
  });

  test("a failed rename puts the old title back and rejects with the backend's message", async () => {
    const store = createAppStore();
    let listLoads = 0;
    // The refetch after the failure stays open, so the cache shows only the rollback.
    serve((call) => {
      if (call === RECENT) return listLoads++ === 0 ? json(recent) : heldOpen().response;
      return json({ detail: "Could not save the title" }, 500);
    });
    const unsubscribe = await loadList(store);

    const rename = store.dispatch(
      chatApi.endpoints.renameConversation.initiate({ id: "c1", title: "New title" }),
    );
    expect(titleOf(store, "c1")).toBe("New title");

    await expect(rename.unwrap()).rejects.toEqual({ status: 500, message: "Could not save the title" });
    await vi.waitFor(() => expect(titleOf(store, "c1")).toBe("Old title"));
    expect(cachedList(store)).toEqual(recent);
    unsubscribe();
  });
});

describe("delete changes the cached list at once", () => {
  test("a delete still in flight already drops the row", async () => {
    const store = createAppStore();
    const remove = heldOpen();
    serve((call) => (call === RECENT ? json(recent) : remove.response));
    const unsubscribe = await loadList(store);

    const deletion = store.dispatch(chatApi.endpoints.deleteConversation.initiate("c1"));
    await vi.waitFor(() => expect(calls()).toContain("DELETE /api/conversations/c1"));

    expect(cachedList(store)?.conversations.map((c) => c.conversation_id)).toEqual(["c2"]);

    remove.send(new Response(null, { status: 204 }));
    await deletion;
    unsubscribe();
  });

  test("a failed delete puts the row back and rejects with the backend's message", async () => {
    const store = createAppStore();
    let listLoads = 0;
    // The refetch after the failure stays open, so the cache shows only the rollback.
    serve((call) => {
      if (call === RECENT) return listLoads++ === 0 ? json(recent) : heldOpen().response;
      return json({ detail: "Could not delete the conversation" }, 500);
    });
    const unsubscribe = await loadList(store);

    const deletion = store.dispatch(chatApi.endpoints.deleteConversation.initiate("c1"));
    expect(cachedList(store)?.conversations.map((c) => c.conversation_id)).toEqual(["c2"]);

    await expect(deletion.unwrap()).rejects.toEqual({
      status: 500,
      message: "Could not delete the conversation",
    });
    await vi.waitFor(() => expect(cachedList(store)).toEqual(recent));
    unsubscribe();
  });
});

describe("session setup refetches the list", () => {
  const cases: [string, (store: AppStore) => unknown, string][] = [
    [
      "creating a session",
      (s) => s.dispatch(chatApi.endpoints.createSession.initiate({ bindSeq: 1 })),
      "POST /api/sessions",
    ],
    [
      "resuming a conversation",
      (s) => s.dispatch(chatApi.endpoints.resumeConversation.initiate({ id: "c2", bindSeq: 2 })),
      "POST /api/conversations/c2/resume",
    ],
  ];

  test.each(cases)("%s refetches the recent conversations", async (_name, run, expected) => {
    const store = createAppStore();
    serve((call) => (call === RECENT ? json(recent) : json({})));
    const unsubscribe = await loadList(store);

    await run(store);
    await vi.waitFor(() => expect(calls()).toEqual([RECENT, expected, RECENT]));
    unsubscribe();
  });
});
