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
import { ApiError, api } from "./client.ts";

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

test("listPendingInteractions reads GET /api/interactions?state=pending", async () => {
  const calls = stubFetch(200, [{ id: "ia_1" }]);
  assert.deepEqual(await api.listPendingInteractions(), [{ id: "ia_1" }]);
  assert.equal(calls[0][0], "/api/interactions?state=pending");
  assert.equal(calls[0][1]?.credentials, "include");
});

test("answerInteraction POSTs the decision and returns the record, also on 409", async () => {
  for (const status of [200, 409]) {
    const calls = stubFetch(status, { id: "ia 1", state: "declined" });
    assert.deepEqual(await api.answerInteraction("ia 1", "accept"), { id: "ia 1", state: "declined" });
    assert.equal(calls[0][0], "/api/interactions/ia%201");
    assert.equal(calls[0][1]?.method, "POST");
    assert.equal(calls[0][1]?.credentials, "include");
    assert.equal(calls[0][1]?.body, JSON.stringify({ decision: "accept" }));
  }
});

test("answerInteraction's other errors are ApiErrors with the detail or status text", async () => {
  stubFetch(404, { detail: "No such interaction" });
  await assert.rejects(
    api.answerInteraction("ia_1", "accept"),
    (err: unknown) => err instanceof ApiError && err.status === 404 && err.message === "No such interaction",
  );

  vi.stubGlobal("fetch", async () => new Response("<html>", { status: 502, statusText: "Bad Gateway" }));
  await assert.rejects(
    api.answerInteraction("ia_1", "decline"),
    (err: unknown) => err instanceof ApiError && err.status === 502 && err.message === "Bad Gateway",
  );

  vi.stubGlobal(
    "fetch",
    async () => new Response(JSON.stringify({ detail: ["x"] }), { status: 500, statusText: "Server Error" }),
  );
  await assert.rejects(
    api.answerInteraction("ia_1", "decline"),
    (err: unknown) => err instanceof ApiError && err.status === 500 && err.message === "Server Error",
  );
});

test("artifactContentUrl uses the backend's conversation content_url as given", () => {
  const content_url = "/api/conversations/c1/artifacts/a1/content";

  assert.equal(api.artifactContentUrl({ artifact_id: "a1", content_url }), content_url);
});

test("artifactContentUrl falls back to the session route when content_url is empty or absent", () => {
  // The backend sends "" when it knows no conversation; fixtures and samples omit it.
  for (const artifact of [{ artifact_id: "a1", content_url: "" }, { artifact_id: "a1" }]) {
    assert.equal(api.artifactContentUrl(artifact), "/api/artifacts/a1/content");
  }
});

test("artifactContentUrl quotes the artifact id in the fallback", () => {
  assert.equal(api.artifactContentUrl({ artifact_id: "a b/c?d" }), "/api/artifacts/a%20b%2Fc%3Fd/content");
});

test("meshProps fetches mesh_url as given and maps an error's detail", async () => {
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  try {
    const url = "/api/conversations/c1/artifacts/m1/mesh";
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ baseUrl: "/b" }), { status: 200 }));
    assert.deepEqual(await api.meshProps(url), { baseUrl: "/b" });
    assert.equal(fetchMock.mock.calls[0][0], url);
    assert.equal(fetchMock.mock.calls[0][1]?.credentials, "include");

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Could not convert out.e for viewing." }), { status: 422 }),
    );
    await assert.rejects(api.meshProps(url), (err: unknown) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.status, 422);
      assert.equal(err.message, "Could not convert out.e for viewing.");
      return true;
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
