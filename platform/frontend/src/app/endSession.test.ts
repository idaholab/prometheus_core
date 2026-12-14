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

/* Every way a session ends: that the session epoch moves on first and again after the
 * cache reset (Review SEC-3: an old request's late 401 must not end the next session),
 * that the event stream closes, then approvals go
 * (Review TECH-4: both kinds of end disconnect and clear them, as the next user may
 * differ), what chat keeps, that the user is forgotten, and that the server-data cache
 * is dropped only after the caller has navigated away (a reset refetches every mounted
 * query, which would 401). */
import { beforeEach, expect, test, vi } from "vitest";

const calls: string[] = [];
vi.mock("@/features/auth", () => ({
  setCurrentUser: (user: unknown) => calls.push(`setCurrentUser(${String(user)})`),
}));
vi.mock("@/features/user-approval", () => ({
  approvalStore: {
    disconnect: () => calls.push("approvals.disconnect"),
    clear: () => calls.push("approvals.clear"),
  },
}));
vi.mock("@/features/chat", () => ({
  chatStore: {
    clear: () => calls.push("chat.clear"),
    suspendForReauth: () => calls.push("chat.suspendForReauth"),
  },
}));

vi.mock("@/lib/api/baseApi", () => ({
  baseApi: { util: { resetApiState: () => ({ type: "api/resetApiState" }) } },
  newSessionEpoch: () => calls.push("session.newEpoch"),
}));
vi.mock("@/lib/api/store", () => ({
  appStore: { dispatch: (action: { type: string }) => calls.push(`dispatch(${action.type})`) },
}));
vi.mock("@/lib/api/stream", () => ({
  eventStream: { stop: () => calls.push("stream.stop") },
}));

vi.mock("@/lib/sessionState", () => ({ resetSessionState: () => calls.push("resetSessionState") }));

const { endSession } = await import("./endSession.ts");

beforeEach(() => {
  calls.length = 0;
});

test("logging out stops the stream, drops approvals, forgets chat's conversation and the user, leaves, then drops the cache", async () => {
  await endSession("logout", () => void calls.push("leave"));
  expect(calls).toEqual([
    "session.newEpoch",
    "stream.stop",
    "approvals.disconnect",
    "approvals.clear",
    "chat.clear",
    "setCurrentUser(null)",
    "leave",
    "dispatch(api/resetApiState)",
    "session.newEpoch",
  ]);
});

test("a lost session stops the stream, drops approvals, keeps chat's conversation for after sign-in, and drops the cache after leaving", async () => {
  await endSession("lost", () => void calls.push("leave"));
  expect(calls).toEqual([
    "session.newEpoch",
    "stream.stop",
    "approvals.disconnect",
    "approvals.clear",
    "chat.suspendForReauth",
    "setCurrentUser(null)",
    "leave",
    "dispatch(api/resetApiState)",
    "session.newEpoch",
  ]);
});

test("drops the cache only once the navigation has finished", async () => {
  await endSession("lost", async () => {
    await Promise.resolve();
    calls.push("left");
  });
  expect(calls.slice(-3)).toEqual(["left", "dispatch(api/resetApiState)", "session.newEpoch"]);
});

// Review SEC-1: a navigation that fails must not leave the previous user's lists cached.
test.each(["logout", "lost"] as const)(
  "%s: a leave that throws still drops the cache, and the error reaches the caller",
  async (how) => {
    const failure = new Error("navigation failed");
    await expect(
      endSession(how, async () => {
        calls.push("leave");
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(calls.slice(-3)).toEqual(["leave", "dispatch(api/resetApiState)", "session.newEpoch"]);
  },
);
