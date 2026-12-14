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

/* The signed-in shell owns the approval store's place on the event stream (Review TECH-4):
 * it subscribes the store while it is mounted, before the stream opens, and a session end
 * clears it. LayoutApp runs with the real chat and approval stores and the real
 * `eventStream`; the transport under it (`openEventStream`) is a fake whose handlers the
 * tests drive, and `fetch` answers the backend. Home is a stand-in, as in
 * `app/router.dom.test.tsx`. A pending reload asks the server synchronously inside the
 * open's delivery, so a count read right after an open is final. */
import { StrictMode } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { EventStreamHandlers } from "@/lib/api/events";
import type { Interaction, User } from "@/lib/api/types";

/** Every source the stream opened, in order, with whether it was closed since. */
const transport = vi.hoisted(() => ({
  sources: [] as { handlers: EventStreamHandlers; closed: boolean }[],
  /** Deliver `onOpen` while `openEventStream` is still running, as a source that connects at once might. */
  openOnConnect: false,
}));
vi.mock("@/lib/api/events", () => ({
  openEventStream: (handlers: EventStreamHandlers) => {
    const source = { handlers, closed: false };
    transport.sources.push(source);
    if (transport.openOnConnect) handlers.onOpen?.();
    return () => {
      source.closed = true;
    };
  },
}));
vi.mock("@/pages/PageHome", () => ({ PageHome: () => <p>Home page</p> }));

// jsdom has no matchMedia; the header's theme picker reads it, and the shell
// docks its sidebar at lg, which this matches. LayoutApp.dom.test.tsx covers
// the shell at each breakpoint.
vi.stubGlobal("matchMedia", (query: string) => ({
  matches: query === "(min-width: 1024px)",
  addEventListener() {},
  removeEventListener() {},
}));

const { setCurrentUser } = await import("@/features/auth");
const { chatStore } = await import("@/features/chat");
const { approvalStore } = await import("@/features/user-approval");
const { endSession } = await import("@/app/endSession");
const { baseApi } = await import("@/lib/api/baseApi");
const { appStore } = await import("@/lib/api/store");
const { eventStream } = await import("@/lib/api/stream");
const { LayoutApp } = await import("./LayoutApp.tsx");

const USER: User = { identifier: "someone", role: "user", provider: "local" };

function interaction(id: string, message: string): Interaction {
  return {
    id,
    kind: "approval",
    // Not the conversation on screen, so the shell shows it as a toast.
    conversation_id: "c-other",
    task_id: "t-1",
    agent: "thermal-agent",
    skill: "run",
    message,
    state: "pending",
    created_at: "2026-12-01T00:00:00Z",
    expires_at: "2099-12-01T00:15:00Z",
  };
}
const OLD = interaction("ia_old", "Delete the old run?");
const NEW = interaction("ia_new", "Archive the new run?");

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** What `GET /api/interactions?state=pending` answers. */
const server = { pending: [] as Interaction[] };

/** "METHOD /path?query" of a request: the RTK Query cache sends a Request, the client a URL and init. */
function callOf(input: RequestInfo | URL, init?: RequestInit): string {
  const request = input instanceof Request ? input : null;
  const url = new URL(request ? request.url : String(input), "http://localhost");
  return `${request?.method ?? init?.method ?? "GET"} ${url.pathname}${url.search}`;
}

const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
  const call = callOf(input, init);
  if (call === "GET /api/interactions?state=pending") return json(server.pending);
  if (call === "GET /api/config") {
    return json({
      profiles: [],
      chat_intro: "",
      chat_suggestion_title: "",
      workflow_suggestions: [],
      auto_approve_steps: false,
      max_upload_bytes: 1024,
    });
  }
  if (call === "POST /api/sessions") {
    return json({
      conversation_id: "c-session",
      profile: "",
      chat_intro: "",
      chat_suggestion_title: "",
      workflow_suggestions: [],
      auto_approve_steps: false,
    });
  }
  const resume = /^POST \/api\/conversations\/([^/]+)\/resume$/.exec(call);
  if (resume) {
    return json({
      conversation_id: decodeURIComponent(resume[1]),
      title: "",
      profile: "",
      auto_approve_steps: false,
      messages: [],
      artifacts: [],
    });
  }
  if (call.startsWith("GET /api/conversations/recent")) return json({ available: true, conversations: [] });
  return json({ detail: `No stub for ${call}` }, 404);
});
vi.stubGlobal("fetch", fetchMock);

const pendingGets = () =>
  fetchMock.mock.calls.filter(
    ([input, init]) => callOf(input, init) === "GET /api/interactions?state=pending",
  ).length;

/** The one source that is open now. */
function liveSource(): EventStreamHandlers {
  const open = transport.sources.filter((s) => !s.closed);
  expect(open).toHaveLength(1);
  return open[0].handlers;
}

/** Waits until a source opened after the first `opened` ones is the live one. */
async function sourceAfter(opened: number): Promise<EventStreamHandlers> {
  await waitFor(() => {
    expect(transport.sources.length).toBeGreaterThan(opened);
    expect(transport.sources.at(-1)?.closed).toBe(false);
  });
  return liveSource();
}

const requested = (i: Interaction) => ({ type: "approval_requested", interaction: i }) as const;
const toast = (i: Interaction) => screen.queryByText(i.message);

/** The shell at `/`, under the app's store, in a router that can leave it for Login. */
function mountShell({ strict = false } = {}) {
  const router = createMemoryRouter(
    [
      { path: "/", element: <LayoutApp />, children: [{ index: true, element: null }] },
      { path: "/login", element: <p>Login page</p> },
    ],
    { initialEntries: ["/"] },
  );
  const tree = (
    <Provider store={appStore}>
      <RouterProvider router={router} />
    </Provider>
  );
  render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  return router;
}

beforeEach(() => {
  fetchMock.mockClear();
  transport.sources = [];
  transport.openOnConnect = false;
  server.pending = [];
  sessionStorage.clear();
  setCurrentUser(USER);
});

// Every store here is module state: leave each test with none subscribed and all empty.
afterEach(() => {
  cleanup();
  chatStore.clear();
  eventStream.stop();
  approvalStore.disconnect();
  approvalStore.clear();
  appStore.dispatch(baseApi.util.resetApiState());
  setCurrentUser(null);
});

test("approval events reach the store only while the shell is mounted", async () => {
  const router = mountShell();
  const source = await sourceAfter(0);

  act(() => source.onApprovalRequested?.(requested(OLD)));
  expect(approvalStore.get(OLD.id)?.interaction.state).toBe("pending");
  expect(await screen.findByText(OLD.message)).toBeInTheDocument();

  await act(() => router.navigate("/login"));
  expect(screen.getByText("Login page")).toBeInTheDocument();
  // The stream itself stays open (chat still listens); only approvals left it.
  act(() => liveSource().onApprovalRequested?.(requested(NEW)));

  expect(approvalStore.get(NEW.id)).toBeUndefined();
});

test("a remounted shell subscribes approvals once: an open reloads pending once, an event adds one entry", async () => {
  server.pending = [OLD];
  const router = mountShell();
  await sourceAfter(0);

  await act(() => router.navigate("/login"));
  act(() => liveSource().onOpen?.());
  expect(pendingGets()).toBe(0); // unmounted: nothing reloads

  await act(() => router.navigate("/"));
  await screen.findByText("Home page");
  act(() => liveSource().onOpen?.());
  expect(pendingGets()).toBe(1);
  expect(await screen.findByText(OLD.message)).toBeInTheDocument();

  act(() => liveSource().onApprovalRequested?.(requested(NEW)));
  expect(screen.getAllByText(NEW.message)).toHaveLength(1);
  expect(screen.getAllByRole("alert")).toHaveLength(2);
});

test("under StrictMode's mount, unmount and mount the shell leaves one approval subscription", async () => {
  server.pending = [OLD];
  mountShell({ strict: true });
  const source = await sourceAfter(0);

  act(() => source.onOpen?.());

  expect(pendingGets()).toBe(1);
  expect(await screen.findByText(OLD.message)).toBeInTheDocument();
  expect(screen.getAllByRole("alert")).toHaveLength(1);
});

test.each([
  ["the test opens the first source after mount", false],
  ["the first source opens while the stream starts it", true],
])(
  "approvals are subscribed before the stream first opens, so that open reloads pending once (%s)",
  async (_how, openOnConnect) => {
    transport.openOnConnect = openOnConnect;
    server.pending = [OLD];
    mountShell();
    const source = await sourceAfter(0);

    if (!openOnConnect) act(() => source.onOpen?.());

    await waitFor(() => expect(approvalStore.get(OLD.id)?.interaction.state).toBe("pending"));
    expect(pendingGets()).toBe(1);
    expect(await screen.findByText(OLD.message)).toBeInTheDocument();
  },
);

// On a first mount chat's bootstrap holds the stream closed until its session answers,
// so both effects have run before any source opens, whatever their order. A shell that
// mounts again while chat is still ready skips that hold (`bootstrap` returns at once),
// so the stream opens inside the effect that starts it: only effect order decides
// whether approvals hear that open.
test("a remount with chat already ready subscribes approvals before the stream opens", async () => {
  const router = mountShell();
  await sourceAfter(0);
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([i, n]) => callOf(i, n) === "POST /api/sessions")).toBe(true),
  );
  await act(() => router.navigate("/login"));
  eventStream.stop(); // the stream closed; chat keeps its session

  transport.openOnConnect = true;
  server.pending = [OLD];
  const opened = transport.sources.length;
  await act(() => router.navigate("/"));
  await sourceAfter(opened);

  expect(transport.sources.length - opened).toBe(1);
  expect(pendingGets()).toBe(1);
  expect(await screen.findByText(OLD.message)).toBeInTheDocument();
});

test("approval events reach the store with chat off the stream", async () => {
  server.pending = [OLD];
  mountShell();
  const source = await sourceAfter(0);
  chatStore.disconnect();

  act(() => source.onOpen?.());
  expect(pendingGets()).toBe(1);
  expect(await screen.findByText(OLD.message)).toBeInTheDocument();

  act(() => source.onApprovalRequested?.(requested(NEW)));

  expect(approvalStore.get(NEW.id)?.interaction.state).toBe("pending");
  expect(screen.getByText(NEW.message)).toBeInTheDocument();
});

test.each(["lost", "logout"] as const)(
  "a %s session end clears approvals; the next sign-in reloads pending once on its first open",
  async (how) => {
    const router = mountShell();
    const first = await sourceAfter(0);
    act(() => first.onApprovalRequested?.(requested(OLD)));
    expect(await screen.findByText(OLD.message)).toBeInTheDocument();

    await act(() => endSession(how, () => router.navigate("/login")));
    expect(screen.getByText("Login page")).toBeInTheDocument();
    expect(approvalStore.get(OLD.id)).toBeUndefined();

    // The next sign-in: the shell mounts again and its stream opens.
    server.pending = [NEW];
    const opened = transport.sources.length;
    const getsBefore = pendingGets();
    setCurrentUser(USER);
    await act(() => router.navigate("/"));
    const next = await sourceAfter(opened);
    // Gone before the new stream's reload could have dropped it.
    expect(approvalStore.get(OLD.id)).toBeUndefined();
    expect(toast(OLD)).not.toBeInTheDocument();

    act(() => next.onOpen?.());

    expect(pendingGets() - getsBefore).toBe(1);
    expect(await screen.findByText(NEW.message)).toBeInTheDocument();
    expect(toast(OLD)).not.toBeInTheDocument();
  },
);

const recentGets = () =>
  fetchMock.mock.calls.filter(([input, init]) =>
    callOf(input, init).startsWith("GET /api/conversations/recent"),
  ).length;

// Review CI-3: the shell starts the stream, and the app store's bridge refetches the sidebar
// list only on an open that follows a drop (Review TECH-2), since the stream does not replay.
test("the shell's first stream open does not refetch the conversation list", async () => {
  server.pending = [OLD];
  mountShell();
  const source = await sourceAfter(0);
  // The session's bind refetches the list; wait until that has landed.
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([i, n]) => callOf(i, n) === "POST /api/sessions")).toBe(true),
  );
  await waitFor(() => expect(recentGets()).toBeGreaterThan(0));
  const before = recentGets();

  act(() => source.onOpen?.());

  // The open's approval reload has answered and rendered, so any refetch it started has been sent.
  expect(await screen.findByText(OLD.message)).toBeInTheDocument();
  expect(recentGets()).toBe(before);
});

test("after a stream drop, the reopen refetches the conversation list once", async () => {
  mountShell();
  const source = await sourceAfter(0);
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([i, n]) => callOf(i, n) === "POST /api/sessions")).toBe(true),
  );
  act(() => source.onOpen?.());
  await waitFor(() => expect(recentGets()).toBeGreaterThan(0));
  const before = recentGets();

  // A transient drop: EventSource reconnects by itself on the same source.
  act(() => source.onError?.({ closed: false, event: new Event("error") }));
  act(() => source.onOpen?.());

  await waitFor(() => expect(recentGets()).toBe(before + 1));
  expect(screen.getByText("Home page")).toBeInTheDocument();
});
