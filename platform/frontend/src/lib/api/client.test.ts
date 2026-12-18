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
import { afterEach, test, vi } from "vitest";
import { ApiError, api, artifactContentUrl, loginUrl, logout } from "./client.ts";
import type { Me } from "./types.ts";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(status: number, body: unknown) {
  const calls: [string, RequestInit | undefined][] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push([url, init]);
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  });
  return calls;
}

test("getTurn reads GET /api/chat/turns/{turn_id} with the auth cookie", async () => {
  const state = { turn_id: "t-1", state: "running", response: null };
  const calls = stubFetch(200, state);
  assert.deepEqual(await api.getTurn("t-1"), state);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "/api/chat/turns/t-1");
  assert.equal(calls[0][1]?.method ?? "GET", "GET");
  assert.equal(calls[0][1]?.credentials, "include");
});

test("getTurn's 404 is an ApiError carrying the status", async () => {
  stubFetch(404, { detail: "No such turn." });
  await assert.rejects(
    api.getTurn("t-1"),
    (err: unknown) => err instanceof ApiError && err.status === 404 && err.message === "No such turn.",
  );
});

test("listAuthProviders reads GET /api/auth/providers and passes the abort signal", async () => {
  const calls = stubFetch(200, [{ provider_id: "entra", display_name: "Entra ID" }]);
  const { signal } = new AbortController();
  assert.deepEqual(await api.listAuthProviders(signal), [{ provider_id: "entra", display_name: "Entra ID" }]);
  assert.equal(calls[0][0], "/api/auth/providers");
  assert.equal(calls[0][1]?.credentials, "include");
  assert.equal(calls[0][1]?.signal, signal);
});

test("me reads GET /api/auth/me, memberships included, with the auth cookie", async () => {
  const me: Me = {
    identifier: "alice",
    role: "user",
    provider: "credentials",
    organizations: [
      {
        id: "org-1",
        name: "Reactor Design",
        is_admin: false,
        roles: [],
        projects: [
          {
            id: "project-1",
            name: "Core Design",
            roles: [
              {
                id: "role-1",
                name: "Design Engineer",
                is_admin: false,
                permissions: [{ resource: "artifact", action: "read" }],
              },
            ],
          },
        ],
      },
    ],
  };
  const calls = stubFetch(200, me);
  assert.deepEqual(await api.me(), me);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "/api/auth/me");
  assert.equal(calls[0][1]?.method ?? "GET", "GET");
  assert.equal(calls[0][1]?.credentials, "include");
});

test("me's 401 is an ApiError, so callers can tell a signed-out session", async () => {
  stubFetch(401, { detail: "Not authenticated" });
  await assert.rejects(api.me(), (err: unknown) => err instanceof ApiError && err.status === 401);
});

test("logout POSTs /api/auth/logout with the auth cookie", async () => {
  const calls = stubFetch(200, {});
  await logout();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "/api/auth/logout");
  assert.equal(calls[0][1]?.method, "POST");
  assert.equal(calls[0][1]?.credentials, "include");
});

test("loginUrl is the provider's login route with the id quoted", () => {
  assert.equal(loginUrl("entra id/x?y"), "/api/auth/login/entra%20id%2Fx%3Fy");
});

test("artifactContentUrl uses the backend's conversation content_url as given", () => {
  const content_url = "/api/conversations/c1/artifacts/a1/content";

  assert.equal(artifactContentUrl({ artifact_id: "a1", content_url }), content_url);
});

test("artifactContentUrl falls back to the session route when content_url is empty or absent", () => {
  // The backend sends "" when it knows no conversation; fixtures and samples omit it.
  for (const artifact of [{ artifact_id: "a1", content_url: "" }, { artifact_id: "a1" }]) {
    assert.equal(artifactContentUrl(artifact), "/api/artifacts/a1/content");
  }
});

test("artifactContentUrl quotes the artifact id in the fallback", () => {
  assert.equal(artifactContentUrl({ artifact_id: "a b/c?d" }), "/api/artifacts/a%20b%2Fc%3Fd/content");
});
