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

/* useArtifactText: inline source as is, otherwise the fetched body, with
 * loading worked out from which url the last result was for. */
import { renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { useArtifactText } from "./useArtifactText.ts";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(respond: (url: string) => Response) {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>((url) =>
    Promise.resolve(respond(url)),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

test("inline source is used as is, with no fetch", () => {
  const fetchMock = stubFetch(() => new Response("unused"));
  const { result } = renderHook(() => useArtifactText("inline", "/a"));
  expect(result.current).toEqual({ text: "inline", loadState: "idle" });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("loads the url, and keeps the last body showing while the next loads", async () => {
  stubFetch((url) => new Response(`body of ${url}`));
  const { result, rerender } = renderHook(({ url }) => useArtifactText("", url), {
    initialProps: { url: "/a" },
  });
  expect(result.current).toEqual({ text: "", loadState: "loading" });
  await waitFor(() => expect(result.current).toEqual({ text: "body of /a", loadState: "idle" }));

  rerender({ url: "/b" });
  expect(result.current).toEqual({ text: "body of /a", loadState: "loading" });
  await waitFor(() => expect(result.current).toEqual({ text: "body of /b", loadState: "idle" }));
});

test("a failed fetch is an error", async () => {
  stubFetch(() => new Response("nope", { status: 500 }));
  const { result } = renderHook(() => useArtifactText("", "/a"));
  await waitFor(() => expect(result.current.loadState).toBe("error"));
});

test("StrictMode's second mount cancels the first fetch", async () => {
  const fetchMock = stubFetch(() => new Response("body"));
  const { result } = renderHook(() => useArtifactText("", "/a"), { wrapper: StrictMode });
  await waitFor(() => expect(result.current).toEqual({ text: "body", loadState: "idle" }));
  const signals = fetchMock.mock.calls.map(([, init]) => init!.signal!);
  expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
});
