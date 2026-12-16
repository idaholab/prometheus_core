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

/* Org settings > Signing keys with the real RTK Query cache and a stubbed backend:
 * the list and its states, and that generating, activating and retiring a key
 * each send their request, refetch the list, and show a failure in its own
 * banner; and that a key's copy button copies its public key. */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { SigningKey } from "@/lib/api/types";
import { createAppStore } from "@/lib/api/store";
import { AdminSigningKeys } from "./AdminSigningKeys.tsx";

function key(kid: string, state: Partial<SigningKey> = {}): SigningKey {
  return {
    id: kid,
    kid,
    public_key_pem: `PEM ${kid}`,
    is_active: false,
    created_at: "2026-11-01T00:00:00Z",
    retired_at: null,
    ...state,
  };
}

const fetchMock = vi.fn<typeof fetch>();

function respond(status: number, body?: unknown) {
  return body === undefined
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** The method and path of each request so far, as "POST /api/admin/signing-keys". */
function requests(): string[] {
  return fetchMock.mock.calls.map(([input]) => {
    const req = input as Request;
    return `${req.method} ${new URL(req.url).pathname}`;
  });
}

function renderKeys() {
  return render(
    <Provider store={createAppStore()}>
      <AdminSigningKeys />
    </Provider>,
  );
}

function row(kid: string) {
  return screen.getByRole("cell", { name: kid }).closest("tr") as HTMLElement;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "clipboard");
});

test("lists the keys with their status, and says when there are none", async () => {
  fetchMock.mockResolvedValueOnce(
    respond(200, [
      key("k-active", { is_active: true }),
      key("k-new"),
      key("k-old", { retired_at: "2026-11-02T00:00:00Z" }),
    ]),
  );
  const { unmount } = renderKeys();

  expect(await screen.findByRole("cell", { name: "k-active" })).toBeInTheDocument();
  expect(within(row("k-active")).getByText("active")).toBeInTheDocument();
  expect(within(row("k-new")).getByRole("button", { name: "Activate k-new" })).toBeInTheDocument();
  expect(within(row("k-old")).queryByRole("button", { name: "Retire k-old" })).not.toBeInTheDocument();
  unmount();

  fetchMock.mockResolvedValueOnce(respond(200, []));
  renderKeys();
  expect(await screen.findByText(/No signing keys yet/)).toBeInTheDocument();
});

test("a failed load shows the backend's message", async () => {
  fetchMock.mockResolvedValueOnce(respond(500, { detail: "Database is down" }));
  renderKeys();
  expect(await screen.findByRole("alert")).toHaveTextContent("Database is down");
  expect(screen.queryByText("Loading...")).not.toBeInTheDocument();
});

test("generating a key sends the request and refetches the list", async () => {
  const user = userEvent.setup();
  fetchMock
    .mockResolvedValueOnce(respond(200, []))
    .mockResolvedValueOnce(respond(201, key("k-1")))
    .mockResolvedValueOnce(respond(200, [key("k-1")]));
  renderKeys();
  await screen.findByText(/No signing keys yet/);

  await user.click(screen.getByRole("button", { name: "Generate key" }));

  expect(await screen.findByRole("cell", { name: "k-1" })).toBeInTheDocument();
  expect(requests()).toEqual([
    "GET /api/admin/signing-keys",
    "POST /api/admin/signing-keys",
    "GET /api/admin/signing-keys",
  ]);
});

test("activating and retiring a key send the request for that key and refetch the list", async () => {
  const user = userEvent.setup();
  fetchMock
    .mockResolvedValueOnce(respond(200, [key("k-1")]))
    .mockResolvedValueOnce(respond(200, key("k-1", { is_active: true })))
    .mockResolvedValueOnce(respond(200, [key("k-1", { is_active: true })]))
    .mockResolvedValueOnce(respond(200, key("k-1", { retired_at: "2026-11-03T00:00:00Z" })))
    .mockResolvedValueOnce(respond(200, [key("k-1", { retired_at: "2026-11-03T00:00:00Z" })]));
  renderKeys();
  await screen.findByRole("cell", { name: "k-1" });

  await user.click(within(row("k-1")).getByRole("button", { name: "Activate k-1" }));
  expect(await within(row("k-1")).findByText("active")).toBeInTheDocument();

  await user.click(within(row("k-1")).getByRole("button", { name: "Retire k-1" }));
  expect(await within(row("k-1")).findByText("retired")).toBeInTheDocument();

  expect(requests()).toEqual([
    "GET /api/admin/signing-keys",
    "POST /api/admin/signing-keys/k-1/activate",
    "GET /api/admin/signing-keys",
    "POST /api/admin/signing-keys/k-1/retire",
    "GET /api/admin/signing-keys",
  ]);
});

/** Answer each request from `routes`, keyed by "METHOD /path"; the last answer for a key repeats. */
function serve(routes: Record<string, Response[]>) {
  fetchMock.mockImplementation(async (input) => {
    const req = input as Request;
    const answers = routes[`${req.method} ${new URL(req.url).pathname}`];
    if (!answers) throw new Error(`unexpected ${req.method} ${req.url}`);
    return (answers.length > 1 ? answers.shift() : answers[0])!.clone();
  });
}

test("a failed action shows its message and keeps the list", async () => {
  const user = userEvent.setup();
  serve({
    "GET /api/admin/signing-keys": [respond(200, [key("k-1")])],
    "POST /api/admin/signing-keys/k-1/activate": [respond(409, { detail: "Another key is being activated" })],
  });
  renderKeys();
  await screen.findByRole("cell", { name: "k-1" });

  await user.click(within(row("k-1")).getByRole("button", { name: "Activate k-1" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Another key is being activated");
  expect(screen.getByRole("cell", { name: "k-1" })).toBeInTheDocument();
});

test("a failed retire shows its message", async () => {
  const user = userEvent.setup();
  serve({
    "GET /api/admin/signing-keys": [respond(200, [key("k-1", { is_active: true })])],
    "POST /api/admin/signing-keys/k-1/retire": [respond(409, { detail: "Can't retire the only active key" })],
  });
  renderKeys();
  await screen.findByRole("cell", { name: "k-1" });

  await user.click(within(row("k-1")).getByRole("button", { name: "Retire k-1" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Can't retire the only active key");
});

test("a failed action's message stays when the list also fails to load", async () => {
  const user = userEvent.setup();
  serve({
    "GET /api/admin/signing-keys": [respond(500, { detail: "Database is down" })],
    "POST /api/admin/signing-keys": [respond(503, { detail: "Key store unavailable" })],
  });
  renderKeys();
  await screen.findByRole("alert");

  // Generate sits outside the table, so it can still be tried
  await user.click(screen.getByRole("button", { name: "Generate key" }));

  await screen.findByText("Key store unavailable");
  expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual([
    "Key store unavailable",
    "Database is down",
  ]);
});

describe("copy key row action", () => {
  const KID = "9f3c2a71";

  /** Stub `navigator.clipboard.writeText`, which jsdom does not provide. */
  function stubClipboard(writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())) {
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    return writeText;
  }

  /** The Actions cell of a key's row, by the column of the "Actions" header. */
  function actionsCell(kid: string) {
    const column = screen.getAllByRole("columnheader").findIndex((th) => th.textContent === "Actions");
    return within(row(kid)).getAllByRole("cell")[column];
  }

  /** Render one inactive key and wait for its row, on real timers (the list load waits on them). */
  async function renderOneKey() {
    fetchMock.mockResolvedValueOnce(respond(200, [key(KID)]));
    const view = renderKeys();
    await screen.findByRole("cell", { name: KID });
    return view;
  }

  afterEach(() => {
    Reflect.deleteProperty(navigator, "clipboard");
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("every row, a retired key's too, leads its Actions cell with a Copy key button named for its key", async () => {
    fetchMock.mockResolvedValueOnce(
      respond(200, [
        key("k-active", { is_active: true }),
        key("k-new"),
        key("k-old", { retired_at: "2026-11-02T00:00:00Z" }),
      ]),
    );
    renderKeys();
    await screen.findByRole("cell", { name: "k-new" });

    // Each Actions cell holds exactly these buttons, in this order. screen.getByRole
    // throws unless the name is unique on the page, so no two rows share a button name
    const actions: Record<string, string[]> = {
      "k-active": ["Copy key", "Retire"],
      "k-new": ["Copy key", "Activate", "Retire"],
      "k-old": ["Copy key"],
    };
    for (const [kid, labels] of Object.entries(actions)) {
      expect(within(screen.getByRole("cell", { name: kid })).queryByRole("button")).not.toBeInTheDocument();
      expect(within(actionsCell(kid)).getAllByRole("button")).toEqual(
        labels.map((label) => screen.getByRole("button", { name: `${label} ${kid}` })),
      );
      const copy = screen.getByRole("button", { name: `Copy key ${kid}` });
      expect(copy.closest("[data-tip]")).toHaveAttribute("data-tip", `Copy key ${kid}`);
    }
  });

  test("signing_keys_copy: a copy writes the public key, keeps the name Copy key, and says Copied for 2 s", async () => {
    const writeText = stubClipboard();
    await renderOneKey();
    vi.useFakeTimers();

    // Found again by name after each change, since a re-render of the table may replace its cell
    await act(async () => fireEvent.click(screen.getByRole("button", { name: `Copy key ${KID}` })));
    expect(writeText).toHaveBeenCalledWith(`PEM ${KID}`);
    expect(within(actionsCell(KID)).getByRole("button", { name: `Copy key ${KID}` })).toBeInTheDocument();
    expect(within(actionsCell(KID)).getByRole("status")).toHaveTextContent("Copied");

    act(() => vi.advanceTimersByTime(2000));
    expect(within(actionsCell(KID)).getByRole("status")).toHaveTextContent(/^$/);
  });

  test("a refused copy keeps the name Copy key, says Couldn't copy, and shows no error banner", async () => {
    stubClipboard(vi.fn(() => Promise.reject(new Error("denied"))));
    await renderOneKey();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: `Copy key ${KID}` })));

    expect(screen.getByRole("button", { name: `Copy key ${KID}` })).toBeInTheDocument();
    expect(within(actionsCell(KID)).getByRole("status")).toHaveTextContent("Couldn't copy");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("unmounting while it says Copied cancels its reset and logs no error", async () => {
    stubClipboard();
    const consoleError = vi.spyOn(console, "error");
    const { unmount } = await renderOneKey();
    vi.useFakeTimers();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: `Copy key ${KID}` })));
    expect(within(actionsCell(KID)).getByRole("status")).toHaveTextContent("Copied");

    unmount();
    // A timer left by the unmount is RTK Query's cache expiry, a minute out; the
    // 2 s reset must not be among them, so none fires in the next 2 s
    const timersAfterUnmount = vi.getTimerCount();
    act(() => vi.advanceTimersByTime(2000));

    expect(vi.getTimerCount()).toBe(timersAfterUnmount);
    expect(consoleError).not.toHaveBeenCalled();
  });

  test("Activate shows only on an inactive key and Retire on any unretired key, both disabled while one is in flight", async () => {
    const user = userEvent.setup();
    let finishActivate!: (response: Response) => void;
    fetchMock.mockImplementation(async (input) => {
      const req = input as Request;
      const path = `${req.method} ${new URL(req.url).pathname}`;
      if (path === "GET /api/admin/signing-keys") {
        return respond(200, [
          key("k-active", { is_active: true }),
          key("k-new"),
          key("k-old", { retired_at: "2026-11-02T00:00:00Z" }),
        ]);
      }
      if (path === "POST /api/admin/signing-keys/k-new/activate") {
        return new Promise<Response>((resolve) => (finishActivate = resolve));
      }
      throw new Error(`unexpected ${path}`);
    });
    renderKeys();
    await screen.findByRole("cell", { name: "k-new" });

    // Found again after each change, since a re-render of the table may replace its cells
    const activate = () => within(row("k-new")).getByRole("button", { name: "Activate k-new" });
    const retire = () => within(row("k-new")).getByRole("button", { name: "Retire k-new" });
    expect(
      within(row("k-active")).queryByRole("button", { name: "Activate k-active" }),
    ).not.toBeInTheDocument();
    expect(within(row("k-active")).getByRole("button", { name: "Retire k-active" })).toBeEnabled();
    expect(within(row("k-old")).queryByRole("button", { name: "Activate k-old" })).not.toBeInTheDocument();
    expect(within(row("k-old")).queryByRole("button", { name: "Retire k-old" })).not.toBeInTheDocument();
    expect(activate()).toBeEnabled();
    expect(retire()).toBeEnabled();

    await user.click(activate());
    expect(activate()).toBeDisabled();
    expect(retire()).toBeDisabled();
    expect(within(row("k-active")).getByRole("button", { name: "Retire k-active" })).toBeEnabled();

    await act(async () => finishActivate(respond(200, key("k-new", { is_active: true }))));
    expect(await within(row("k-new")).findByRole("button", { name: "Retire k-new" })).toBeEnabled();
  });
});
