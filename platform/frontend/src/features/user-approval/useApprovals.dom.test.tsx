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

/* The approval hooks over the RTK Query cache: `useApprovals` gives one entry per cached
 * row, with `answering` and `error` from that row's answer mutation, and `useAnswerApproval`
 * answers a pending row once. The hooks render under `<Provider store>` on a real store;
 * `fetch` is stubbed. */
import type { ReactNode } from "react";
import { Provider } from "react-redux";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { baseApi } from "@/lib/api/baseApi";
import { createAppStore, type AppStore } from "@/lib/api/store";
import type { Interaction } from "@/lib/api/types";
import { approvalsApi } from "./approvalsApi.ts";
import { useAnswerApproval, useApprovals } from "./useApprovals.ts";

const fetchMock = vi.fn<typeof fetch>();

const PENDING_LIST = "GET /api/interactions?state=pending";

/* A mutation of another feature, such as a chat rename. Their endpoints are internal to
 * their features, so this test injects its own, as baseApi.dom.test.tsx does. */
const UNRELATED = "POST /api/unrelated";
const unrelatedApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    unrelatedChange: build.mutation<{ ok: boolean }, void>({
      query: () => ({ url: "/unrelated", method: "POST" }),
    }),
  }),
});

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

/** A response held open until the returned `release` answers it. */
function held(): { response: Promise<Response>; release: (response: Response) => void } {
  let release: (response: Response) => void = () => {};
  const response = new Promise<Response>((resolve) => (release = resolve));
  return { response, release };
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

/** Render both hooks under `<Provider store>`, counting renders. */
function renderApprovals(store: AppStore) {
  let renders = 0;
  const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
  const view = renderHook(
    () => {
      renders += 1;
      return { approvals: useApprovals(), answer: useAnswerApproval() };
    },
    { wrapper },
  );
  return { ...view, renders: () => renders };
}

/** Change the cached list as an `approval_requested` or `approval_resolved` event would, and
 * wait for the store to tell its subscribers: RTK's auto-batching holds that notice back. */
async function patchRows(store: AppStore, change: (rows: Interaction[]) => Interaction[]) {
  const notified = new Promise<void>((resolve) => {
    const unsubscribe = store.subscribe(() => {
      unsubscribe();
      resolve();
    });
  });
  await act(async () => {
    store.dispatch(approvalsApi.util.updateQueryData("listPendingInteractions", undefined, change));
    await notified;
  });
}

/** Run `step` in `act` and wait until the store tells its subscribers of a state that
 * passes `check`: RTK's auto-batching can hold that notice back after the action lands. */
async function untilNotified(
  store: AppStore,
  check: (state: ReturnType<AppStore["getState"]>) => boolean,
  step: () => Promise<unknown>,
) {
  const notified = new Promise<void>((resolve) => {
    const unsubscribe = store.subscribe(() => {
      if (!check(store.getState())) return;
      unsubscribe();
      resolve();
    });
  });
  await act(async () => {
    await step();
    await notified;
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("approval_hooks_over_cache", () => {
  const first = interaction({ id: "ia_1" });
  const second = interaction({ id: "ia_2", message: "Overwrite the mesh?" });

  test("useApprovals gives one entry per cached row and follows every cache change until unmounted", async () => {
    serve(() => json([first]));
    const store = createAppStore();
    const { result, unmount, renders } = renderApprovals(store);

    await waitFor(() => expect([...result.current.approvals.keys()]).toEqual(["ia_1"]));
    expect(calls()).toEqual([PENDING_LIST]);
    expect(result.current.approvals.get("ia_1")).toEqual({
      interaction: first,
      answering: false,
      error: null,
    });

    await patchRows(store, (rows) => [...rows, second]);
    expect([...result.current.approvals.keys()]).toEqual(["ia_1", "ia_2"]);
    expect(result.current.approvals.get("ia_2")).toEqual({
      interaction: second,
      answering: false,
      error: null,
    });

    unmount();
    const before = renders();
    await patchRows(store, (rows) => rows.slice(1));
    expect(renders()).toBe(before);
  });

  test("an in-flight answer shows answering on that entry only, and a second answer sends no second POST", async () => {
    const post = held();
    const accepted = interaction({ id: "ia_1", state: "accepted", resolved_by: "user" });
    serve((call) => (call === PENDING_LIST ? json([first, second]) : post.response));
    const { result } = renderApprovals(createAppStore());
    await waitFor(() => expect(result.current.approvals.size).toBe(2));

    let answered!: Promise<void>;
    act(() => {
      answered = result.current.answer("ia_1", "accept");
    });
    await waitFor(() => expect(result.current.approvals.get("ia_1")?.answering).toBe(true));
    expect(result.current.approvals.get("ia_2")).toEqual({
      interaction: second,
      answering: false,
      error: null,
    });

    await act(() => result.current.answer("ia_1", "decline"));
    expect(calls()).toEqual([PENDING_LIST, "POST /api/interactions/ia_1"]);
    expect(await (fetchMock.mock.calls[1][0] as Request).json()).toEqual({ decision: "accept" });

    post.release(json(accepted));
    await act(() => answered);
    await waitFor(() =>
      expect(result.current.approvals.get("ia_1")).toEqual({
        interaction: accepted,
        answering: false,
        error: null,
      }),
    );
  });

  test.each([
    ["the backend's detail", { detail: "The agent stopped waiting." }, "The agent stopped waiting."],
    ["the generic message when the detail is empty", { detail: "" }, "Could not send your answer."],
  ])("a failed answer shows %s on its entry, and the row stays pending", async (_name, body, message) => {
    serve((call) => (call === PENDING_LIST ? json([first, second]) : json(body, 500)));
    const { result } = renderApprovals(createAppStore());
    await waitFor(() => expect(result.current.approvals.size).toBe(2));

    await act(() => result.current.answer("ia_1", "accept"));

    await waitFor(() =>
      expect(result.current.approvals.get("ia_1")).toEqual({
        interaction: first,
        answering: false,
        error: message,
      }),
    );
    expect(result.current.approvals.get("ia_2")).toEqual({
      interaction: second,
      answering: false,
      error: null,
    });
  });

  test("a row resolved while its answer is out shows answering: false and error: null, before and after the answer fails", async () => {
    const post = held();
    const resolved = interaction({ id: "ia_1", state: "accepted", resolved_by: "agent" });
    serve((call) => (call === PENDING_LIST ? json([first]) : post.response));
    const store = createAppStore();
    const { result } = renderApprovals(store);
    await waitFor(() => expect(result.current.approvals.size).toBe(1));

    let answered!: Promise<void>;
    act(() => {
      answered = result.current.answer("ia_1", "decline");
    });
    await waitFor(() => expect(result.current.approvals.get("ia_1")?.answering).toBe(true));

    await patchRows(store, () => [resolved]);
    expect(result.current.approvals.get("ia_1")).toEqual({
      interaction: resolved,
      answering: false,
      error: null,
    });

    post.release(json({ detail: "The agent stopped waiting." }, 500));
    await act(() => answered);
    await waitFor(() => expect(store.getState().api.mutations["answer:ia_1"]?.status).toBe("rejected"));
    expect(result.current.approvals.get("ia_1")).toEqual({
      interaction: resolved,
      answering: false,
      error: null,
    });
  });

  test("useAnswerApproval stays the same function across renders and leaves an unknown or resolved id alone", async () => {
    const resolved = interaction({ id: "ia_2", state: "declined", resolved_by: "user" });
    const accepted = interaction({ id: "ia_1", state: "accepted", resolved_by: "user" });
    serve((call) => (call === PENDING_LIST ? json([first, resolved]) : json(accepted)));
    const { result, rerender } = renderApprovals(createAppStore());
    await waitFor(() => expect(result.current.approvals.size).toBe(2));
    const answer = result.current.answer;
    rerender();
    expect(result.current.answer).toBe(answer);

    await act(() => answer("ia_unknown", "accept"));
    await act(() => answer("ia_2", "accept"));
    expect(calls()).toEqual([PENDING_LIST]);

    await act(() => answer("ia_1", "accept"));
    expect(calls()).toEqual([PENDING_LIST, "POST /api/interactions/ia_1"]);
    await waitFor(() =>
      expect(result.current.approvals.get("ia_1")).toEqual({
        interaction: accepted,
        answering: false,
        error: null,
      }),
    );
  });

  test("useApprovals keeps the same map when an unrelated mutation runs", async () => {
    const post = held();
    serve((call) => {
      if (call === PENDING_LIST) return json([first]);
      if (call === UNRELATED) return json({ ok: true });
      return post.response;
    });
    const store = createAppStore();
    const { result } = renderApprovals(store);
    await waitFor(() => expect([...result.current.approvals.keys()]).toEqual(["ia_1"]));
    const before = result.current.approvals;

    await untilNotified(
      store,
      (state) => state.api.mutations.unrelated?.status === "fulfilled",
      () =>
        store.dispatch(
          unrelatedApi.endpoints.unrelatedChange.initiate(undefined, { fixedCacheKey: "unrelated" }),
        ),
    );
    expect(calls()).toEqual([PENDING_LIST, UNRELATED]);
    expect(result.current.approvals).toBe(before);

    let answered!: Promise<void>;
    act(() => {
      answered = result.current.answer("ia_1", "accept");
    });
    await waitFor(() => expect(result.current.approvals.get("ia_1")?.answering).toBe(true));
    expect(result.current.approvals).not.toBe(before);

    post.release(json(interaction({ id: "ia_1", state: "accepted", resolved_by: "user" })));
    await act(() => answered);
  });
});
