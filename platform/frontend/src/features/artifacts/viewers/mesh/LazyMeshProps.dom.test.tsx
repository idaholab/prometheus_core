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

/* LazyMeshProps waits for the viewport, fetches once, and recovers from a failure.
 * `fetch` is stubbed; the RTK Query store is real. */
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { baseApi, onUnauthorized } from "@/lib/api/baseApi";
import { createAppStore, type AppStore } from "@/lib/api/store";

import { LazyMeshProps } from "./LazyMeshProps.tsx";
import { MESH_FETCH_TIMEOUT_MS } from "./meshApi.ts";

/** A controllable IntersectionObserver: `enter()` reports every observed element visible. */
const observers: { cb: IntersectionObserverCallback; els: Element[] }[] = [];
class FakeObserver {
  els: Element[] = [];
  constructor(public cb: IntersectionObserverCallback) {
    observers.push(this);
  }
  observe(el: Element) {
    this.els.push(el);
  }
  disconnect() {
    this.els = [];
  }
}
const enter = () =>
  act(() => {
    for (const o of observers)
      o.cb(
        o.els.map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry),
        o as unknown as IntersectionObserver,
      );
  });

const fetchMock = vi.fn<typeof fetch>();
const json = (status: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
  );
const paths = () => fetchMock.mock.calls.map(([input]) => new URL((input as Request).url).pathname);

let store: AppStore;
beforeEach(() => {
  observers.length = 0;
  store = createAppStore();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("IntersectionObserver", FakeObserver);
});
afterEach(() => {
  onUnauthorized(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A body the viewer can render: a base URL and a manifest naming a VTP file. */
const mesh = (datasetId: string) => ({
  datasetId,
  baseUrl: `/api/artifacts/mesh/${datasetId}`,
  manifest: { files: [{ index: 0, timestep_index: 0, time_value: 0, filename: "surface_t0000.vtp" }] },
});

const MESH_URL = "/api/conversations/c1/artifacts/m1/mesh";
const lazy = (
  children: (props: Record<string, unknown>) => ReactNode = (p) => <div>viewer {String(p.datasetId)}</div>,
) => (
  <Provider store={store}>
    <LazyMeshProps meshUrl={MESH_URL} downloadUrl="/api/c" title="out.e" height="450px">
      {children}
    </LazyMeshProps>
  </Provider>
);
const renderLazy = () => render(lazy());

test("nothing is fetched until the viewer comes near the viewport, then mesh_url once", async () => {
  fetchMock.mockImplementation(() => json(200, mesh("ds1")));
  renderLazy();

  expect(fetchMock).not.toHaveBeenCalled();
  // Nothing is in flight yet, so the placeholder doesn't claim to be busy.
  expect(screen.getByRole("button", { name: "Load mesh" }).parentElement).toHaveAttribute(
    "aria-busy",
    "false",
  );

  enter();
  expect(await screen.findByText("viewer ds1")).toBeInTheDocument();
  // mesh_url as given: no second /api in front of it.
  expect(paths()).toEqual([MESH_URL]);
  expect((fetchMock.mock.calls[0][0] as Request).credentials).toBe("include");
});

test("a failed conversion shows why, a download link, and retries on request", async () => {
  fetchMock.mockImplementationOnce(() => json(422, { detail: "Could not convert out.e for viewing." }));
  fetchMock.mockImplementationOnce(() => json(200, mesh("ds1")));
  renderLazy();
  enter();

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not convert out.e for viewing.");
  expect(screen.getByRole("link", { name: "Download original file" })).toHaveAttribute("href", "/api/c");

  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("viewer ds1")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("a server error that isn't a conversion failure shows plain words", async () => {
  fetchMock.mockImplementation(() => json(500, { detail: "Traceback (most recent call last)" }));
  renderLazy();
  enter();

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The mesh couldn't be prepared. Try again, or download the file.",
  );
});

test("a 401 hands the session to Login, like every other server-data request", async () => {
  const unauthorized = vi.fn();
  onUnauthorized(unauthorized);
  fetchMock.mockImplementation(() => json(401, { detail: "Not authenticated" }));
  renderLazy();
  enter();

  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(unauthorized).toHaveBeenCalledTimes(1);
});

test("without IntersectionObserver it loads at once", async () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  fetchMock.mockImplementation(() => json(200, mesh("ds2")));
  renderLazy();

  expect(await screen.findByText("viewer ds2")).toBeInTheDocument();
});

test("a successful response without mesh data shows the failure card", async () => {
  fetchMock.mockImplementation(() => json(200, { datasetId: "ds3" }));
  renderLazy();
  enter();

  expect(await screen.findByRole("alert")).toHaveTextContent("The server returned no mesh data.");
  expect(screen.queryByText(/viewer/)).not.toBeInTheDocument();
});

test("a request that never answers times out into the failure card", async () => {
  vi.useFakeTimers();
  try {
    fetchMock.mockImplementation(
      (input) =>
        new Promise((_resolve, reject) => {
          const { signal } = input as Request;
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    renderLazy();
    enter();
    await act(async () => {});
    expect(screen.getByText(/Preparing mesh/)).toBeInTheDocument();

    await act(async () => {
      // Past the timeout, plus a frame for the store's batched notification.
      await vi.advanceTimersByTimeAsync(MESH_FETCH_TIMEOUT_MS + 100);
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Preparing the mesh took too long.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

test("the Load mesh button fetches a viewer the observer hasn't reported", async () => {
  fetchMock.mockImplementation(() => json(200, mesh("ds4")));
  renderLazy();

  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Load mesh" }));

  expect(await screen.findByText("viewer ds4")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("while loading the placeholder is busy and says the first view can take a while", async () => {
  fetchMock.mockReturnValue(new Promise(() => {}));
  renderLazy();
  enter();

  const progress = await screen.findByText(/the first view can take a minute/);
  expect(progress.closest("[aria-busy]")).toHaveAttribute("aria-busy", "true");
  expect(screen.queryByRole("button", { name: "Load mesh" })).not.toBeInTheDocument();
});

test("a viewer that crashes after loading still offers the file", async () => {
  fetchMock.mockImplementation(() => json(200, mesh("ds5")));
  const Crash = () => {
    throw new Error("WebGL context lost");
  };
  vi.spyOn(console, "error").mockImplementation(() => {}); // React logs the caught error
  render(lazy(() => <Crash />));
  enter();

  expect(await screen.findByRole("alert")).toHaveTextContent("The mesh viewer crashed.");
  expect(screen.getByRole("link", { name: "Download original file" })).toHaveAttribute("href", "/api/c");
});

test("a remount shows an already fetched mesh at once, without fetching again", async () => {
  fetchMock.mockImplementation(() => json(200, mesh("ds6")));
  const first = renderLazy();
  enter();
  expect(await screen.findByText("viewer ds6")).toBeInTheDocument();
  first.unmount();

  renderLazy();

  expect(screen.getByText("viewer ds6")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("the end of a session forgets fetched meshes, so the next user fetches their own", async () => {
  fetchMock.mockImplementation(() => json(200, mesh("ds7")));
  const first = renderLazy();
  enter();
  expect(await screen.findByText("viewer ds7")).toBeInTheDocument();
  first.unmount();

  store.dispatch(baseApi.util.resetApiState()); // what endSession does

  renderLazy();
  expect(screen.queryByText("viewer ds7")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Load mesh" })).toBeInTheDocument();
});
