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

/* endSession() on the app's real RTK Query store (Review SEC-2): user A's cached
 * conversation list is gone for the next user, and a list request still in flight when the
 * session ends neither refills the cache nor keeps the sidebar's poll going. Only `fetch`
 * is stubbed; the store, chat's store and the stream are the real ones. Approvals have no
 * store of their own: they live in the server-data cache, which the session's reset empties.
 * Runs in jsdom: `@/features/chat` and `@/features/auth` load their React screens.
 * Outside its feature, a file may import chat only through `@/features/chat`, which exports
 * neither `chatApi` nor the sidebar's poll interval. So the list is reached through
 * `baseApi.endpoints`, which holds `chatApi`'s endpoints once `endSession` has loaded chat. */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { getCurrentUser, setCurrentUser } from "@/features/auth";
import { approvalsApi } from "@/features/user-approval";
import { baseApi, onUnauthorized } from "@/lib/api/baseApi";
import { appStore } from "@/lib/api/store";
import { eventStream } from "@/lib/api/stream";
import type { ConversationHistoryResponse, Interaction, User } from "@/lib/api/types";
import { endSession } from "./endSession.ts";

const RECENT = "/api/conversations/recent";
/** The sidebar's poll while a row is pending (`PENDING_POLL_MS` in ChatHistory.tsx). */
const POLL_MS = 8000;

/** User A's list, with a pending row: the sidebar polls while one is pending. */
const userA: ConversationHistoryResponse = {
  available: true,
  conversations: [
    {
      conversation_id: "conv-a1",
      title: "User A's private chat",
      query: "mesh the bracket",
      status: "pending",
      timestamp: "2026-01-02T03:04:05Z",
      pending: true,
    },
  ],
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** The list GETs, each answered when the test says so. */
let listRequests: ((response: Response) => void)[] = [];
const fetchMock = vi.fn<typeof fetch>((input) => {
  const path = new URL((input as Request).url).pathname;
  if (path !== RECENT) return Promise.reject(new TypeError(`no route for ${path}`));
  return new Promise<Response>((resolve) => listRequests.push(resolve));
});

type AppAction = Parameters<typeof appStore.dispatch>[0];
/** The part of `getRecentConversations` (`features/chat/chatApi.ts`) this test uses. */
type RecentListEndpoint = {
  initiate: (arg: undefined, options: { subscriptionOptions: { pollingInterval: number } }) => AppAction;
  select: () => (state: ReturnType<typeof appStore.getState>) => {
    data?: ConversationHistoryResponse;
    isUninitialized: boolean;
  };
};
/** The list endpoint as `baseApi` holds it once `chatApi` has injected it. */
const recentList = () =>
  (baseApi.endpoints as Record<string, RecentListEndpoint | undefined>).getRecentConversations;
const cachedList = () => recentList()!.select()(appStore.getState());

/** Subscribe the list as the sidebar does: polling while a row is pending, else not. */
function subscribeList(pollingInterval = POLL_MS): { unsubscribe: () => void } {
  const initiate = recentList()!.initiate(undefined, { subscriptionOptions: { pollingInterval } });
  return appStore.dispatch(initiate) as unknown as { unsubscribe: () => void };
}

beforeEach(() => {
  vi.useFakeTimers();
  listRequests = [];
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  onUnauthorized(null);
  setCurrentUser(null);
  eventStream.stop();
  appStore.dispatch(baseApi.util.resetApiState());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test.each(["logout", "lost"] as const)(
  "%s: user A's cached list is gone, and a list request in flight neither refills it nor keeps polling",
  async (how) => {
    // The sidebar's subscription: seeded with user A's rows, polling for the pending one.
    expect(recentList(), "chatApi has injected its list endpoint").toBeDefined();
    const sidebar = subscribeList();
    await vi.waitFor(() => expect(listRequests).toHaveLength(1));
    listRequests[0](json(userA));
    await vi.waitFor(() => expect(cachedList().data).toEqual(userA));

    // The next poll is in flight when the session ends.
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(listRequests).toHaveLength(2);

    // Leaving unmounts the sidebar, which drops its subscription.
    await endSession(how, () => sidebar.unsubscribe());
    listRequests[1](json(userA));
    await vi.advanceTimersByTimeAsync(0);

    expect(cachedList().data).toBeUndefined();
    expect(cachedList().isUninitialized).toBe(true);

    await vi.advanceTimersByTimeAsync(5 * POLL_MS);
    expect(listRequests).toHaveLength(2);
    expect(cachedList().data).toBeUndefined();
  },
);

// Review SEC-3: a request sent in user A's session that answers 401 after sign-out is that
// old session's answer; it must not send user B, who has signed in since, back to Login.
test("a 401 to user A's request that answers after sign-out and sign-in does not end user B's session", async () => {
  const userB: User = { identifier: "user-b", role: "user", provider: "local" };
  const sessionEnded = vi.fn();
  onUnauthorized(sessionEnded);
  setCurrentUser({ identifier: "user-a", role: "user", provider: "local" });

  // A's sidebar sends its list request, and it is still out when A signs out.
  const sidebarA = subscribeList(0);
  await vi.waitFor(() => expect(listRequests).toHaveLength(1));
  await endSession("logout", () => sidebarA.unsubscribe());
  setCurrentUser(userB); // B signs in; signing in moves no epoch

  listRequests[0](json({ detail: "Not authenticated" }, 401));
  await vi.advanceTimersByTimeAsync(0);
  expect(sessionEnded).not.toHaveBeenCalled();
  expect(getCurrentUser()).toEqual(userB);

  // A 401 to B's own request still ends B's session.
  subscribeList(0);
  await vi.waitFor(() => expect(listRequests).toHaveLength(2));
  listRequests[1](json({ detail: "Not authenticated" }, 401));
  await vi.waitFor(() => expect(sessionEnded).toHaveBeenCalledTimes(1));
});

// Review SEC-3: the old page stays mounted while `leave` waits for Login, so a request of
// user A's can answer 401 before endSession has reset the cache. The epoch moves on before
// `leave`, so that answer is A's, not a reason to end a session again.
test("a 401 to user A's request that answers while endSession is still leaving does not call the handler", async () => {
  const sessionEnded = vi.fn();
  onUnauthorized(sessionEnded);
  setCurrentUser({ identifier: "user-a", role: "user", provider: "local" });

  const sidebarA = appStore.dispatch(
    recentList()!.initiate(undefined, { subscriptionOptions: { pollingInterval: 0 } }),
  ) as unknown as PromiseLike<unknown> & { unsubscribe: () => void };
  await vi.waitFor(() => expect(listRequests).toHaveLength(1));

  await endSession("logout", async () => {
    // Still on A's page: A's request answers 401 and settles before Login shows.
    listRequests[0](json({ detail: "Not authenticated" }, 401));
    await sidebarA;
    sidebarA.unsubscribe();
  });

  expect(sessionEnded).not.toHaveBeenCalled();
});

describe("logout_empties_approvals", () => {
  /** User A's request, pending in the cached list. */
  const requestA: Interaction = {
    id: "ia-a1",
    kind: "approval",
    conversation_id: "conv-a1",
    task_id: "task-a1",
    agent: "mesh-agent",
    skill: "mesh",
    message: "Mesh the **bracket**?",
    state: "pending",
    created_at: "2026-01-02T03:04:05Z",
    expires_at: "2026-01-02T03:09:05Z",
  };
  const answerKey = `answer:${requestA.id}`;
  const pendingList = () => approvalsApi.endpoints.listPendingInteractions.select()(appStore.getState());

  /** The pending-list GETs and the answer POSTs, each answered when the test says so;
   * nothing else has a route. */
  let listGets: ((response: Response) => void)[] = [];
  let answerRequests: ((response: Response) => void)[] = [];
  const answerFetch = vi.fn<typeof fetch>((input) => {
    const request = input as Request;
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/api/interactions" && url.search === "?state=pending") {
      return new Promise<Response>((resolve) => listGets.push(resolve));
    }
    if (request.method === "POST" && url.pathname === `/api/interactions/${requestA.id}`) {
      return new Promise<Response>((resolve) => answerRequests.push(resolve));
    }
    return Promise.reject(new TypeError(`no route for ${request.method} ${url.pathname}`));
  });

  beforeEach(() => {
    listGets = [];
    answerRequests = [];
    answerFetch.mockClear();
    vi.stubGlobal("fetch", answerFetch);
  });

  test("logout leaves no approval in the cache, and an answer that settles after it writes nothing back", async () => {
    // Seeded straight into the cache: no mounted hook subscribes the list, so nothing refetches it.
    await appStore.dispatch(
      approvalsApi.util.upsertQueryData("listPendingInteractions", undefined, [requestA]),
    );
    expect(pendingList().data).toEqual([requestA]);

    // User A accepts, and the POST is still out when the session ends.
    const answer = appStore.dispatch(
      approvalsApi.endpoints.answerInteraction.initiate(
        { id: requestA.id, decision: "accept" },
        { fixedCacheKey: answerKey },
      ),
    );
    await vi.waitFor(() => expect(answerRequests).toHaveLength(1));
    expect(appStore.getState().api.mutations[answerKey]?.status).toBe("pending");

    const leave = vi.fn();
    await endSession("logout", leave);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(pendingList().isUninitialized).toBe(true);
    expect(pendingList().data).toBeUndefined();
    expect(appStore.getState().api.mutations[answerKey]).toBeUndefined();

    // The answer settles for user A's session, after it ended.
    answerRequests[0](
      json({ ...requestA, state: "accepted", resolved_by: "user", resolved_at: "2026-01-02T03:05:00Z" }),
    );
    await answer;
    await vi.advanceTimersByTimeAsync(0);

    expect(pendingList().isUninitialized).toBe(true);
    expect(pendingList().data).toBeUndefined();
    expect(appStore.getState().api.mutations[answerKey]).toBeUndefined();
    expect(answerFetch).toHaveBeenCalledTimes(1);
  });

  test("logout leaves no approval in the cache, and a list request in flight writes nothing back", async () => {
    // The shell's list request is out; its subscriber unmounts on leaving, so nothing refetches after the reset.
    const shell = appStore.dispatch(approvalsApi.endpoints.listPendingInteractions.initiate());
    await vi.waitFor(() => expect(listGets).toHaveLength(1));
    expect(pendingList().isLoading).toBe(true);

    const leave = vi.fn(() => shell.unsubscribe());
    await endSession("logout", leave);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(pendingList().isUninitialized).toBe(true);

    // User A's list answers after the session ended.
    listGets[0](json([requestA]));
    await shell;
    await vi.advanceTimersByTimeAsync(0);

    expect(pendingList().isUninitialized).toBe(true);
    expect(pendingList().data).toBeUndefined();
    expect(listGets).toHaveLength(1);
  });
});
