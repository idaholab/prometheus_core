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
 * is stubbed; the store, the chat and approval stores and the stream are the real ones.
 * Runs in jsdom: `@/features/chat` and `@/features/auth` load their React screens.
 * Outside its feature, a file may import chat only through `@/features/chat`, which exports
 * neither `chatApi` nor the sidebar's poll interval. So the list is reached through
 * `baseApi.endpoints`, which holds `chatApi`'s endpoints once `endSession` has loaded chat. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { baseApi } from "@/lib/api/baseApi";
import { appStore } from "@/lib/api/store";
import { eventStream } from "@/lib/api/stream";
import type { ConversationHistoryResponse } from "@/lib/api/types";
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

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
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

/** Subscribe the list as the sidebar does while a row is pending. */
function subscribeList(): { unsubscribe: () => void } {
  const initiate = recentList()!.initiate(undefined, { subscriptionOptions: { pollingInterval: POLL_MS } });
  return appStore.dispatch(initiate) as unknown as { unsubscribe: () => void };
}

beforeEach(() => {
  vi.useFakeTimers();
  listRequests = [];
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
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
