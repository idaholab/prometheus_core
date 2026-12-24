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

/* The stream-to-cache bridge on a fresh store and a fake stream: an event runs the rules
 * registered for its type, an open after an unplanned drop refetches the reconnect tags and
 * any other open does not, a key registered again replaces what it registered before, and the
 * rules of every key run. The last tests bridge the real `eventStream` over a fake transport. */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { baseApi } from "./baseApi.ts";
import type { EventStreamHandlers } from "./events.ts";
import { createAppStore, type AppStore } from "./store.ts";
import { bridgeStreamToCache, registerStreamRules, type StreamRule } from "./streamCache.ts";
import { eventStream, type StreamHandlers, type StreamOpen } from "./stream.ts";
import type { StatusEvent, TaskDoneEvent, TaskProgressEvent, TurnDoneEvent } from "./types.ts";

// The bridge knows no feature; each probe stands in for a feature list with its list tag.
const LIST_TAG = { type: "Conversation", id: "LIST" } as const;
const OTHER_TAG = { type: "Workflows", id: "LIST" } as const;

interface ProbeData {
  fetches: number;
  note: string | null;
}

const probe = baseApi.injectEndpoints({
  endpoints: (build) => ({
    streamCacheProbe: build.query<ProbeData, void>({
      query: () => "/stream-cache-probe",
      providesTags: [LIST_TAG],
    }),
    streamCacheOtherProbe: build.query<ProbeData, void>({
      query: () => "/stream-cache-other-probe",
      providesTags: [OTHER_TAG],
    }),
  }),
  overrideExisting: true,
});

const probes = { list: probe.endpoints.streamCacheProbe, other: probe.endpoints.streamCacheOtherProbe };
type ProbeName = keyof typeof probes;

// Test-only keys. The registry is module state with no reset, so `beforeEach` puts both keys
// back to a known state, which a second registration under the same key does.
const KEY = "streamCache.test";
const OTHER_KEY = "streamCache.test.other";

// `status` has no rule.
const turnDoneRefetchesList: StreamRule = { on: "turn_done", invalidate: [LIST_TAG] };
const progressNotesList: StreamRule = {
  on: "task_progress",
  update: (e, dispatch) => {
    dispatch(
      probe.util.updateQueryData("streamCacheProbe", undefined, (draft) => {
        draft.note = e.message;
      }),
    );
  },
};

const turnDone: TurnDoneEvent = {
  type: "turn_done",
  turn_id: "t1",
  response: { turn_id: "t1", status: "answer" },
};
const status: StatusEvent = { type: "status", turn_id: "t1", message: "Thinking" };
const progress: TaskProgressEvent = { type: "task_progress", task_id: "job-1", message: "Halfway" };
const taskDone: TaskDoneEvent = { type: "task_done", task_id: "job-1", state: "completed" };

const fetchMock = vi.fn<typeof fetch>();

// The transport under the real `eventStream`: each source it opens, with the handlers to drive.
const sources = vi.hoisted(() => [] as { handlers: EventStreamHandlers; closed: boolean }[]);
vi.mock("./events.ts", () => ({
  openEventStream: (handlers: EventStreamHandlers) => {
    const source = { handlers, closed: false };
    sources.push(source);
    return () => {
      source.closed = true;
    };
  },
}));

/** The transport's live source. */
function source(): EventStreamHandlers {
  const last = sources.at(-1);
  if (!last || last.closed) throw new Error("the stream has no live source");
  return last.handlers;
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

function stream(): StreamHandlers {
  if (!subscriber) throw new Error("the bridge did not subscribe to the stream");
  return subscriber;
}

let store: AppStore;
let cleanups: (() => void)[] = [];

/** Bridge a fresh store to `through`. */
function bridge(through: Pick<typeof eventStream, "subscribe"> = fakeStream) {
  store = createAppStore();
  cleanups.push(bridgeStreamToCache(store, through));
}

/** Hold a subscription to each probe so it refetches when invalidated. */
async function subscribeProbes(...names: ProbeName[]) {
  for (const name of names.length ? names : (["list"] as const)) {
    const query = store.dispatch(probes[name].initiate());
    cleanups.push(() => query.unsubscribe());
    await query;
  }
}

/** Bridge a fresh store to the fake stream, and subscribe the probes. */
async function startProbes(...names: ProbeName[]) {
  bridge();
  await subscribeProbes(...names);
}

const probeState = (name: ProbeName = "list") => probes[name].select()(store.getState());
const cached = (name: ProbeName = "list") => probeState(name).data;

/** Wait until the probe's cache holds the answer to its fetch number `n`. */
const fetched = (n: number, name: ProbeName = "list") =>
  vi.waitFor(() => expect(cached(name)?.fetches).toBe(n));

/** An invalidation starts its refetch in the same dispatch, so a probe that is still
 * fulfilled right after an event means the event started no fetch. */
const notRefetching = (name: ProbeName = "list") => expect(probeState(name).status).toBe("fulfilled");

beforeEach(() => {
  registerStreamRules(KEY, [turnDoneRefetchesList, progressNotesList], { staleOnReconnect: [LIST_TAG] });
  registerStreamRules(OTHER_KEY, []);

  // Each probe path counts its own fetches.
  const fetches = new Map<string, number>();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input) => {
    const path = new URL((input as Request).url).pathname;
    const n = (fetches.get(path) ?? 0) + 1;
    fetches.set(path, n);
    return new Response(JSON.stringify({ fetches: n, note: null }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  cleanups = [];
  vi.unstubAllGlobals();
});

test("a turn_done rule refetches the tagged list; a status event with no rule does not", async () => {
  await startProbes();
  expect(fetchMock).toHaveBeenCalledTimes(1);

  stream().onTurnDone?.(turnDone);
  expect(probeState().status).toBe("pending"); // what notRefetching() relies on
  await fetched(2);
  expect(fetchMock).toHaveBeenCalledTimes(2);

  stream().onStatus?.(status);
  notRefetching();

  // The next fetch is the reconnect's after a drop, so the status event added none in between.
  stream().onOpen?.({ first: false, afterDrop: true });
  await fetched(3);
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

test("an update rule writes the event into the cached data without a fetch", async () => {
  await startProbes();
  expect(cached()).toEqual({ fetches: 1, note: null });

  stream().onTaskProgress?.(progress);
  expect(cached()).toEqual({ fetches: 1, note: "Halfway" });
  notRefetching();

  // The next fetch is the reconnect's after a drop, and it answers with the server's data again.
  stream().onOpen?.({ first: false, afterDrop: true });
  await fetched(2);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(cached()).toEqual({ fetches: 2, note: null });
});

test("registering a key again replaces its rules and reconnect tags instead of adding to them", async () => {
  registerStreamRules(KEY, [turnDoneRefetchesList], { staleOnReconnect: [LIST_TAG] });
  registerStreamRules(KEY, [turnDoneRefetchesList], { staleOnReconnect: [LIST_TAG] });
  await startProbes();

  // One rule left, so one invalidation and one refetch; a second would refetch again after it.
  stream().onTurnDone?.(turnDone);
  await fetched(2);
  notRefetching();

  // The next fetch is the reconnect's after a drop, so the turn_done made only one; the open makes one too.
  stream().onOpen?.({ first: false, afterDrop: true });
  await fetched(3);
  notRefetching();
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

test("the rules and reconnect tags of every key run", async () => {
  registerStreamRules(OTHER_KEY, [{ on: "task_done", invalidate: () => [OTHER_TAG] }], {
    staleOnReconnect: [OTHER_TAG],
  });
  await startProbes("list", "other");
  expect(fetchMock).toHaveBeenCalledTimes(2);

  // Each key's rule fires for its own event and refetches only its own list.
  stream().onTaskDone?.(taskDone);
  notRefetching("list");
  await fetched(2, "other");

  stream().onTurnDone?.(turnDone);
  notRefetching("other");
  await fetched(2, "list");
  expect(fetchMock).toHaveBeenCalledTimes(4);

  // One open after a drop refetches the reconnect tags of both keys.
  stream().onOpen?.({ first: false, afterDrop: true });
  await fetched(3, "list");
  await fetched(3, "other");
  expect(fetchMock).toHaveBeenCalledTimes(6);
});

// Review TECH-2: only an open after an unplanned drop refetches; events were lost only then.
test("an open after an unplanned drop refetches the reconnect tags", async () => {
  await startProbes();

  stream().onOpen?.({ first: false, afterDrop: true });
  expect(probeState().status).toBe("pending");
  await fetched(2);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("the first open does not refetch the reconnect tags", async () => {
  await startProbes();

  stream().onOpen?.({ first: true, afterDrop: false });
  notRefetching();

  // The next fetch is the turn_done's, so the open made none.
  stream().onTurnDone?.(turnDone);
  await fetched(2);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

// Review TECH-2, end to end: the real `eventStream` decides `afterDrop`, and the bridge acts on it.
test("through the real eventStream, the first open after start() does not refetch the reconnect tags", async () => {
  bridge(eventStream);
  cleanups.push(() => eventStream.stop());
  await subscribeProbes();

  eventStream.start();
  source().onOpen?.();
  notRefetching();

  // The next fetch is the turn_done's, so the open made none.
  source().onTurnDone?.(turnDone);
  await fetched(2);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("through the real eventStream, an open after an error refetches the reconnect tags", async () => {
  bridge(eventStream);
  cleanups.push(() => eventStream.stop());
  eventStream.start();
  source().onOpen?.();
  await subscribeProbes();
  expect(fetchMock).toHaveBeenCalledTimes(1);

  // The source drops and recovers by itself.
  source().onError?.({ closed: false, event: new Event("error") });
  source().onOpen?.();
  expect(probeState().status).toBe("pending");
  await fetched(2);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("a planned reopen (suspend release) does not refetch the reconnect tags", async () => {
  bridge(eventStream);
  cleanups.push(() => eventStream.stop());
  eventStream.start();
  source().onOpen?.();
  await subscribeProbes();
  expect(fetchMock).toHaveBeenCalledTimes(1);

  const release = eventStream.suspend();
  release();
  expect(sources.filter((s) => !s.closed)).toHaveLength(1);
  source().onOpen?.();
  notRefetching();

  // The next fetch is the turn_done's, so the reopen made none.
  source().onTurnDone?.(turnDone);
  await fetched(2);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

describe("bridge_refetch_on_reopen", () => {
  // KEY keeps LIST_TAG fresh only after a drop; OTHER_KEY opts OTHER_TAG in to the reopen after a rebind.
  beforeEach(() => {
    registerStreamRules(OTHER_KEY, [], { staleOnReopen: [OTHER_TAG] });
  });

  test.each([
    ["the first open refetches nothing", { first: true, afterDrop: false }, []],
    ["an open after a drop refetches only the reconnect tags", { first: false, afterDrop: true }, ["list"]],
    ["a reopen after a rebind refetches only the reopen tags", { first: false, afterDrop: false }, ["other"]],
  ] as [string, StreamOpen, ProbeName[]][])("%s", async (_name, open, refetched) => {
    await startProbes("list", "other");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    stream().onOpen?.(open);
    // An invalidation starts its refetch in the same dispatch, so each probe's status says
    // right away whether the open invalidated its tag.
    for (const name of ["list", "other"] as const) {
      expect(probeState(name).status).toBe(refetched.includes(name) ? "pending" : "fulfilled");
    }
    for (const name of refetched) await fetched(2, name);
    expect(fetchMock).toHaveBeenCalledTimes(2 + refetched.length);
  });

  test("through the real eventStream, a reopen after a suspend release refetches the reopen tags only", async () => {
    bridge(eventStream);
    cleanups.push(() => eventStream.stop());
    eventStream.start();
    source().onOpen?.();
    await subscribeProbes("list", "other");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    eventStream.suspend()();
    expect(sources.filter((s) => !s.closed)).toHaveLength(1);
    source().onOpen?.();
    expect(probeState("other").status).toBe("pending");
    notRefetching("list");
    await fetched(2, "other");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
