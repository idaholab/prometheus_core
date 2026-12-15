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

/* The approval requests' RTK Query endpoints: the pending list and the answer send the
 * backend's method, path and body, an answer's record (also on 409) replaces its cached
 * row, and any other failure is an `ApiQueryError` that leaves the row pending.
 * `fetch` is stubbed; the store is real. */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { baseApi } from "@/lib/api/baseApi";
import { createAppStore, type AppStore } from "@/lib/api/store";
import type { StreamHandlers } from "@/lib/api/stream";
import { bridgeStreamToCache } from "@/lib/api/streamCache";
import type { ApprovalRequestedEvent, ApprovalResolvedEvent, Interaction } from "@/lib/api/types";
import { approvalsApi, mergePending } from "./approvalsApi.ts";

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

const PENDING_LIST = "GET /api/interactions?state=pending";

/** A reply the test sends later: `serve` returns `reply`, and `send` answers it. */
function held(): { reply: Promise<Response>; send: (response: Response) => void } {
  let send: (response: Response) => void = () => {};
  const reply = new Promise<Response>((resolve) => {
    send = resolve;
  });
  return { reply, send };
}

/** A pending approval request with made-up values; `overrides` changes any field. */
function interaction(overrides: Partial<Interaction> = {}): Interaction {
  return {
    id: "ia_1",
    kind: "approval",
    conversation_id: "c1",
    task_id: "t1",
    turn_id: null,
    agent: "artifact-debug-agent",
    skill: "request_approval_demo",
    message: "Delete **3 volumes**?",
    state: "pending",
    created_at: "2026-01-02T03:04:05Z",
    expires_at: "2026-01-02T03:34:05Z",
    resolved_at: null,
    resolved_by: null,
    ...overrides,
  };
}

/** The cached pending list of `store`. */
function cachedRows(store: AppStore): Interaction[] | undefined {
  return approvalsApi.endpoints.listPendingInteractions.select()(store.getState()).data;
}

/** The status of `store`'s pending-list query. */
function listStatus(store: AppStore) {
  return approvalsApi.endpoints.listPendingInteractions.select()(store.getState()).status;
}

/** Load the pending list into `store`'s cache and keep it subscribed, as the shell does.
 * Returns the unsubscribe (the subscription itself is a thenable, which `await` would unwrap). */
async function loadPending(store: AppStore, rows: Interaction[]): Promise<() => void> {
  const list = store.dispatch(approvalsApi.endpoints.listPendingInteractions.initiate());
  await list;
  expect(cachedRows(store)).toEqual(rows);
  return list.unsubscribe;
}

/** A stream that hands its one subscriber back to the test. */
let subscriber: StreamHandlers | null = null;
const fakeStream = {
  subscribe: (handlers: StreamHandlers) => {
    subscriber = handlers;
    return () => {
      subscriber = null;
    };
  },
};
let cleanups: (() => void)[] = [];

function stream(): StreamHandlers {
  if (!subscriber) throw new Error("the bridge did not subscribe to the stream");
  return subscriber;
}

/** A fresh store bridged to the fake stream, with `rows` as its loaded pending list. */
async function bridgedStore(rows: Interaction[]): Promise<AppStore> {
  serve(() => json(rows));
  const store = createAppStore();
  cleanups.push(bridgeStreamToCache(store, fakeStream));
  cleanups.push(await loadPending(store, rows));
  return store;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  cleanups = [];
  vi.unstubAllGlobals();
});

describe("approvals_endpoints_list_and_answer", () => {
  const first = interaction({ id: "ia_1" });
  const second = interaction({ id: "ia_2", message: "Overwrite the mesh?" });

  test("listPendingInteractions GETs /api/interactions?state=pending with the session cookie", async () => {
    serve(() => json([first, second]));
    const store = createAppStore();

    const unsubscribe = await loadPending(store, [first, second]);

    expect(calls()).toEqual([PENDING_LIST]);
    expect(requestAt(0).credentials).toBe("include");
    unsubscribe();
  });

  test.each([200, 409])(
    "answerInteraction POSTs the decision to the URL-encoded /api/interactions/{id} and returns the record on %i",
    async (status) => {
      const record = interaction({ id: "ia 1", state: "declined", resolved_by: "user" });
      serve(() => json(record, status));

      const data = await createAppStore()
        .dispatch(approvalsApi.endpoints.answerInteraction.initiate({ id: "ia 1", decision: "accept" }))
        .unwrap();

      expect(data).toEqual(record);
      expect(calls()).toEqual(["POST /api/interactions/ia%201"]);
      const request = requestAt(0);
      expect(request.credentials).toBe("include");
      expect(await request.json()).toEqual({ decision: "accept" });
    },
  );

  test("a 200 answer's record replaces its cached row", async () => {
    const store = createAppStore();
    const accepted = interaction({
      id: "ia_1",
      state: "accepted",
      resolved_by: "user",
      resolved_at: "2026-01-02T03:10:00Z",
    });
    serve((call) => (call === PENDING_LIST ? json([first, second]) : json(accepted)));
    const unsubscribe = await loadPending(store, [first, second]);

    await store.dispatch(
      approvalsApi.endpoints.answerInteraction.initiate({ id: "ia_1", decision: "accept" }),
    );

    expect(cachedRows(store)).toEqual([accepted, second]);
    unsubscribe();
  });

  test("a 409 answer resolves with the record already resolved elsewhere, and its row takes it", async () => {
    const store = createAppStore();
    const declinedElsewhere = interaction({
      id: "ia_1",
      state: "declined",
      resolved_by: "user",
      resolved_at: "2026-01-02T03:09:00Z",
    });
    serve((call) => (call === PENDING_LIST ? json([first, second]) : json(declinedElsewhere, 409)));
    const unsubscribe = await loadPending(store, [first, second]);

    const answer = store.dispatch(
      approvalsApi.endpoints.answerInteraction.initiate({ id: "ia_1", decision: "accept" }),
    );
    const result = await answer;

    expect(result).toEqual({ data: declinedElsewhere });
    const mutation = approvalsApi.endpoints.answerInteraction.select(answer.requestId)(store.getState());
    expect(mutation.isError).toBe(false);
    expect(mutation.data).toEqual(declinedElsewhere);
    expect(cachedRows(store)).toEqual([declinedElsewhere, second]);
    unsubscribe();
  });

  test.each([
    [404, json({ detail: "No such interaction" }, 404), "No such interaction"],
    [500, json({ detail: "The agent is not answering" }, 500), "The agent is not answering"],
    [502, new Response("<html>", { status: 502 }), "Request failed (502)"],
  ])(
    "a %i answer rejects as an ApiQueryError with its message and the row stays pending",
    async (status, response, message) => {
      const store = createAppStore();
      serve((call) => (call === PENDING_LIST ? json([first, second]) : response));
      const unsubscribe = await loadPending(store, [first, second]);

      await expect(
        store
          .dispatch(approvalsApi.endpoints.answerInteraction.initiate({ id: "ia_1", decision: "decline" }))
          .unwrap(),
      ).rejects.toEqual({ status, message });

      expect(calls()).toEqual([PENDING_LIST, "POST /api/interactions/ia_1"]);
      expect(cachedRows(store)).toEqual([first, second]);
      unsubscribe();
    },
  );
});

describe("approvals_events_update_cache", () => {
  const first = interaction({ id: "ia_1" });
  const second = interaction({ id: "ia_2", message: "Overwrite the mesh?" });

  const requested = (row: Interaction): ApprovalRequestedEvent => ({
    type: "approval_requested",
    interaction: row,
  });
  const resolved = (
    id: string,
    state: ApprovalResolvedEvent["state"],
    resolvedBy: ApprovalResolvedEvent["resolved_by"],
  ): ApprovalResolvedEvent => ({
    type: "approval_resolved",
    interaction_id: id,
    state,
    resolved_by: resolvedBy,
  });

  beforeEach(() => {
    // Only the clock, so a resolve's `resolved_at` is known; timers and promises run as usual.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-02T03:20:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("approval_requested adds a pending row, and replaces the pending row of its id", async () => {
    const store = await bridgedStore([first]);

    stream().onApprovalRequested?.(requested(second));
    expect(cachedRows(store)).toEqual([first, second]);

    const reworded = interaction({ id: "ia_1", message: "Delete **4 volumes**?" });
    stream().onApprovalRequested?.(requested(reworded));
    expect(cachedRows(store)).toEqual([reworded, second]);
  });

  test("approval_resolved sets the known row's state, resolved_by and resolved_at", async () => {
    const store = await bridgedStore([first, second]);

    stream().onApprovalResolved?.(resolved("ia_1", "expired", "timeout"));

    expect(cachedRows(store)).toEqual([
      { ...first, state: "expired", resolved_by: "timeout", resolved_at: "2026-01-02T03:20:00.000Z" },
      second,
    ]);
  });

  test("approval_resolved keeps the resolved_at the row already has", async () => {
    const store = await bridgedStore([first]);
    stream().onApprovalResolved?.(resolved("ia_1", "accepted", "user"));

    // The same event delivered again later, as after a reconnect.
    vi.setSystemTime(new Date("2026-01-02T03:25:00Z"));
    stream().onApprovalResolved?.(resolved("ia_1", "accepted", "user"));

    expect(cachedRows(store)).toEqual([
      { ...first, state: "accepted", resolved_by: "user", resolved_at: "2026-01-02T03:20:00.000Z" },
    ]);
  });

  test("a pending approval_requested sent again after the resolve leaves the row resolved", async () => {
    const store = await bridgedStore([first]);
    stream().onApprovalResolved?.(resolved("ia_1", "declined", "user"));
    const declined = {
      ...first,
      state: "declined",
      resolved_by: "user",
      resolved_at: "2026-01-02T03:20:00.000Z",
    };
    expect(cachedRows(store)).toEqual([declined]);

    stream().onApprovalRequested?.(requested(first));

    expect(cachedRows(store)).toEqual([declined]);
  });

  test("approval_resolved for an unknown id changes nothing", async () => {
    const store = await bridgedStore([first, second]);

    stream().onApprovalResolved?.(resolved("ia_unknown", "accepted", "user"));

    expect(cachedRows(store)).toEqual([first, second]);
  });

  /** A fresh store bridged to the fake stream whose first pending-list GET answers `reply`.
   * Returns the store and the list's subscription, which `await` settles with the GET. */
  function bridgedFirstGet(reply: Response | Promise<Response>) {
    serve(() => reply);
    const store = createAppStore();
    cleanups.push(bridgeStreamToCache(store, fakeStream));
    const list = store.dispatch(approvalsApi.endpoints.listPendingInteractions.initiate());
    cleanups.push(list.unsubscribe);
    return { store, list };
  }

  test("an approval_requested during the first in-flight GET lands, and the GET's answer merges over it", async () => {
    const get = held();
    const { store, list } = bridgedFirstGet(get.reply);
    await vi.waitFor(() => expect(calls()).toEqual([PENDING_LIST]));
    expect(cachedRows(store)).toBeUndefined();

    stream().onApprovalRequested?.(requested(second));
    expect(cachedRows(store)).toEqual([second]);

    // The GET started before the event, so its list does not have ia_2 yet.
    get.send(json([first]));
    await list;

    expect(cachedRows(store)).toEqual([second, first]);
    expect(calls()).toEqual([PENDING_LIST]);
  });

  test("an approval_requested after a 502 list lands in the list and refetches the whole list", async () => {
    let gets = 0;
    serve(() => (gets++ === 0 ? new Response("<html>", { status: 502 }) : json([first, second])));
    const store = createAppStore();
    cleanups.push(bridgeStreamToCache(store, fakeStream));
    const list = store.dispatch(approvalsApi.endpoints.listPendingInteractions.initiate());
    cleanups.push(list.unsubscribe);
    await list;
    expect(listStatus(store)).toBe("rejected");
    expect(cachedRows(store)).toBeUndefined();

    stream().onApprovalRequested?.(requested(second));

    expect(cachedRows(store)).toEqual([second]);
    // The failed GET's request ia_1 comes back with the refetch, behind the event's row.
    await vi.waitFor(() => expect(cachedRows(store)).toEqual([second, first]));
    expect(calls()).toEqual([PENDING_LIST, PENDING_LIST]);
    expect(listStatus(store)).toBe("fulfilled");
  });

  test("after resetApiState, an approval_resolved changes nothing and an approval_requested starts a list without the old rows", async () => {
    const store = await bridgedStore([first, second]);
    store.dispatch(baseApi.util.resetApiState());
    expect(cachedRows(store)).toBeUndefined();

    stream().onApprovalResolved?.(resolved("ia_1", "accepted", "user"));
    expect(cachedRows(store)).toBeUndefined();

    const next = interaction({ id: "ia_9", message: "Delete the run?" });
    stream().onApprovalRequested?.(requested(next));

    expect(cachedRows(store)).toEqual([next]);
    expect(calls()).toEqual([PENDING_LIST]);
  });

  test("approval_resolved for an unknown id with no list loaded leaves the list without data", async () => {
    const { store, list } = bridgedFirstGet(new Response("<html>", { status: 502 }));
    await list;
    expect(listStatus(store)).toBe("rejected");

    stream().onApprovalResolved?.(resolved("ia_unknown", "accepted", "user"));

    expect(cachedRows(store)).toBeUndefined();
    expect(listStatus(store)).toBe("rejected");
  });
});

describe("approvals_refetch_merge", () => {
  const first = interaction({ id: "ia_1" });
  const second = interaction({ id: "ia_2", message: "Overwrite the mesh?" });
  const third = interaction({ id: "ia_3", message: "Restart the solver?" });
  const fourth = interaction({ id: "ia_4", message: "Archive the run?" });
  const accepted = interaction({
    id: "ia_1",
    state: "accepted",
    resolved_by: "user",
    resolved_at: "2026-01-02T03:10:00Z",
  });

  test("mergePending with no droppable ids drops no cached row", () => {
    expect(mergePending([first, second], [third], [])).toEqual([first, second, third]);
  });

  test("an invalidation while the list GET is out runs one more GET after it, which merges with its own snapshot", async () => {
    const gets = [held(), held()];
    let n = 0;
    serve(() => gets[n++].reply);
    const store = createAppStore();
    const list = store.dispatch(approvalsApi.endpoints.listPendingInteractions.initiate());
    cleanups.push(list.unsubscribe);
    await vi.waitFor(() => expect(calls()).toEqual([PENDING_LIST]));

    // Two reopens while the first GET is out add one GET, not two.
    store.dispatch(approvalsApi.util.invalidateTags([{ type: "Interaction", id: "PENDING" }]));
    store.dispatch(approvalsApi.util.invalidateTags([{ type: "Interaction", id: "PENDING" }]));
    gets[0].send(json([first, second]));
    await vi.waitFor(() => expect(calls()).toEqual([PENDING_LIST, PENDING_LIST]));
    expect(cachedRows(store)).toEqual([first, second]);

    // The second GET started with ia_1 and ia_2 cached as pending, so it may drop ia_1.
    gets[1].send(json([second]));
    await vi.waitFor(() => expect(cachedRows(store)).toEqual([second]));
    expect(calls()).toEqual([PENDING_LIST, PENDING_LIST]);
  });

  test("mergePending keeps the cached order and resolved rows, drops unlisted pending rows, and adds new ones at the end", () => {
    const reworded = interaction({ id: "ia_3", message: "Restart the solver now?" });

    // The server still lists ia_1 as pending: the cached resolved row does not go back.
    const merged = mergePending([second, accepted, third], [reworded, fourth, first], ["ia_2", "ia_3"]);

    expect(merged).toEqual([accepted, reworded, fourth]);
  });

  test("a refetch keeps the resolved row, drops the pending row the server no longer lists, and keeps the listed one", async () => {
    const store = createAppStore();
    serve((call) => (call === PENDING_LIST ? json([first, second, third]) : json(accepted)));
    cleanups.push(await loadPending(store, [first, second, third]));
    await store.dispatch(
      approvalsApi.endpoints.answerInteraction.initiate({ id: "ia_1", decision: "accept" }),
    );
    expect(cachedRows(store)).toEqual([accepted, second, third]);

    // ia_2 was answered elsewhere while the stream was down; ia_4 is new.
    serve(() => json([third, fourth]));
    const refetch = store.dispatch(
      approvalsApi.endpoints.listPendingInteractions.initiate(undefined, { forceRefetch: true }),
    );
    cleanups.push(refetch.unsubscribe);
    await refetch;

    expect(calls()).toEqual([PENDING_LIST, "POST /api/interactions/ia_1", PENDING_LIST]);
    expect(cachedRows(store)).toEqual([accepted, third, fourth]);
  });

  test("an open after a drop refetches the pending list; the first open does not", async () => {
    const store = await bridgedStore([first, second]);

    stream().onOpen?.({ first: true, afterDrop: false });
    // An invalidation starts its refetch in the same dispatch, so a list still fulfilled
    // right after the open means the open started no fetch.
    expect(listStatus(store)).toBe("fulfilled");
    expect(calls()).toEqual([PENDING_LIST]);
    expect(cachedRows(store)).toEqual([first, second]);

    serve(() => json([second]));
    stream().onOpen?.({ first: false, afterDrop: true });

    await vi.waitFor(() => expect(cachedRows(store)).toEqual([second]));
    expect(calls()).toEqual([PENDING_LIST, PENDING_LIST]);
  });

  test("mergePending drops only the unlisted pending rows named droppable", () => {
    // ia_2 arrived after the GET started, so it is not droppable; the resolved row stays.
    const merged = mergePending([first, second, accepted], [third], ["ia_1"]);

    expect(merged).toEqual([second, accepted, third]);
  });

  test("a row an event adds while a refetch is out survives the refetch", async () => {
    const store = await bridgedStore([first]);
    const get = held();
    serve(() => get.reply);
    const refetch = store.dispatch(
      approvalsApi.endpoints.listPendingInteractions.initiate(undefined, { forceRefetch: true }),
    );
    cleanups.push(refetch.unsubscribe);
    await vi.waitFor(() => expect(calls()).toEqual([PENDING_LIST, PENDING_LIST]));

    stream().onApprovalRequested?.({ type: "approval_requested", interaction: second });
    expect(cachedRows(store)).toEqual([first, second]);

    // ia_1 was pending when the refetch started and is unlisted; ia_2 came after it started.
    get.send(json([]));
    await refetch;

    expect(cachedRows(store)).toEqual([second]);
  });

  /** A store with pending ia_1 loaded, an answer to it held at the POST (under its
   * `answer:ia_1` key, as `useAnswerApproval` sends it), and a refetch that no longer
   * lists ia_1, which keeps it because its answer is out. Returns the store, the held POST
   * and the answer. */
  async function answerOutWhenRefetchOmitsIt() {
    const store = createAppStore();
    serve(() => json([first]));
    cleanups.push(await loadPending(store, [first]));
    const post = held();
    serve((call) => (call === PENDING_LIST ? json([]) : post.reply));
    const answer = store.dispatch(
      approvalsApi.endpoints.answerInteraction.initiate(
        { id: "ia_1", decision: "accept" },
        { fixedCacheKey: "answer:ia_1" },
      ),
    );
    await vi.waitFor(() => expect(calls()).toEqual([PENDING_LIST, "POST /api/interactions/ia_1"]));

    const refetch = store.dispatch(
      approvalsApi.endpoints.listPendingInteractions.initiate(undefined, { forceRefetch: true }),
    );
    cleanups.push(refetch.unsubscribe);
    await refetch;
    expect(cachedRows(store)).toEqual([first]);
    return { store, post, answer };
  }

  test("an unlisted row whose answer is out stays through a refetch, so a failed answer keeps the row and its error", async () => {
    const { store, post, answer } = await answerOutWhenRefetchOmitsIt();

    post.send(json({ detail: "The agent is not answering" }, 500));
    await answer;

    expect(cachedRows(store)).toEqual([first]);
    const entry = store.getState().api.mutations["answer:ia_1"];
    expect(entry?.status).toBe("rejected");
    expect(entry?.error).toEqual({ status: 500, message: "The agent is not answering" });
  });

  test("an unlisted row whose answer is out stays through a refetch and resolves when the answer succeeds", async () => {
    const { store, post, answer } = await answerOutWhenRefetchOmitsIt();

    post.send(json(accepted));
    await answer;

    expect(cachedRows(store)).toEqual([accepted]);
    expect(store.getState().api.mutations["answer:ia_1"]?.status).toBe("fulfilled");
  });
});

describe("bridge_refetch_on_reopen", () => {
  const first = interaction({ id: "ia_1" });
  const second = interaction({ id: "ia_2", message: "Overwrite the mesh?" });

  test("a row resolved elsewhere while a rebind held the stream closed leaves the list on the reopen's refetch", async () => {
    const store = await bridgedStore([first, second]);

    // ia_1 was answered in another tab while the stream was closed, so its approval_resolved
    // was lost; the pending list no longer has it.
    serve(() => json([second]));
    stream().onOpen?.({ first: false, afterDrop: false });

    await vi.waitFor(() => expect(cachedRows(store)).toEqual([second]));
    expect(calls()).toEqual([PENDING_LIST, PENDING_LIST]);
  });
});
