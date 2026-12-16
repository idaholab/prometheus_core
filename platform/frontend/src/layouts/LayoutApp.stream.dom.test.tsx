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

/* The signed-in shell's approvals (Review TECH-4): its toasts load the pending list into the
 * app store's cache when the shell mounts, the app store's bridge keeps that list following
 * the event stream, and a session end empties the cache. LayoutApp runs with the real chat
 * store, the real app store and the real `eventStream`; the transport under it
 * (`openEventStream`) is a fake whose handlers the tests drive, and `fetch` answers the
 * backend. Home is a stand-in, as in `app/router.dom.test.tsx`. A test that sends an event
 * first waits for the shell's load, so the event lands on a loaded list rather than on one
 * that a GET still out will merge over (`approvalsApi.test.ts` covers that case). */
import { StrictMode } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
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
const { approvalsApi } = await import("@/features/user-approval");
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

/** What `GET /api/interactions?state=pending` answers: 401 once the session is gone. */
const server = { pending: [] as Interaction[], signedIn: true };

/** "METHOD /path?query" of a request: the RTK Query cache sends a Request, the client a URL and init. */
function callOf(input: RequestInfo | URL, init?: RequestInit): string {
  const request = input instanceof Request ? input : null;
  const url = new URL(request ? request.url : String(input), "http://localhost");
  return `${request?.method ?? init?.method ?? "GET"} ${url.pathname}${url.search}`;
}

const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
  const call = callOf(input, init);
  if (call === "GET /api/interactions?state=pending") {
    return server.signedIn ? json(server.pending) : json({ detail: "Not authenticated" }, 401);
  }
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

/** Whether `call` ("METHOD /path?query") was sent. */
const sent = (call: string) => fetchMock.mock.calls.some(([input, init]) => callOf(input, init) === call);
/** Waits until chat's bootstrap has bound the session. */
const sessionPosted = () => waitFor(() => expect(sent("POST /api/sessions")).toBe(true));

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

/** The cached pending list, as the shell's toasts read it. */
const cachedPending = () => approvalsApi.endpoints.listPendingInteractions.select()(appStore.getState());
/** The cached record of `i`, if any. */
const cached = (i: Interaction) => cachedPending().data?.find((row) => row.id === i.id);
/** Waits until the shell's pending list has loaded, so no GET of it is still out. */
const pendingLoaded = () => waitFor(() => expect(cachedPending().isSuccess).toBe(true));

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
  server.signedIn = true;
  sessionStorage.clear();
  setCurrentUser(USER);
});

// Every store here is module state: leave each test with none subscribed and all empty.
afterEach(() => {
  cleanup();
  chatStore.clear();
  eventStream.stop();
  appStore.dispatch(baseApi.util.resetApiState());
  setCurrentUser(null);
});

test("approval events reach the cache through the app store's bridge; the toasts leave with the shell", async () => {
  const router = mountShell();
  const source = await sourceAfter(0);
  await pendingLoaded();

  act(() => source.onApprovalRequested?.(requested(OLD)));
  expect(cached(OLD)?.state).toBe("pending");
  expect(await screen.findByText(OLD.message)).toBeInTheDocument();

  await act(() => router.navigate("/login"));
  expect(screen.getByText("Login page")).toBeInTheDocument();
  // The stream stays open (chat still listens) and the bridge belongs to the app store, so the
  // event still reaches the cache; with the shell gone, no toast shows it.
  act(() => liveSource().onApprovalRequested?.(requested(NEW)));

  expect(cached(NEW)?.state).toBe("pending");
  expect(toast(NEW)).not.toBeInTheDocument();
});

test("a remounted shell reads the cached list: no second load, and an event adds one entry", async () => {
  server.pending = [OLD];
  const router = mountShell();
  await sourceAfter(0);
  expect(await screen.findByText(OLD.message)).toBeInTheDocument();

  await act(() => router.navigate("/login"));
  act(() => liveSource().onOpen?.());
  expect(pendingGets()).toBe(1); // the first mount's load only

  await act(() => router.navigate("/"));
  await screen.findByText("Home page");
  act(() => liveSource().onOpen?.());
  expect(pendingGets()).toBe(1);
  expect(await screen.findByText(OLD.message)).toBeInTheDocument();

  act(() => liveSource().onApprovalRequested?.(requested(NEW)));
  expect(await screen.findAllByText(NEW.message)).toHaveLength(1);
  expect(screen.getAllByRole("alert")).toHaveLength(2);
});

test("under StrictMode's mount, unmount and mount the shell loads the pending list once", async () => {
  server.pending = [OLD];
  mountShell({ strict: true });
  const source = await sourceAfter(0);

  act(() => source.onOpen?.());

  expect(await screen.findByText(OLD.message)).toBeInTheDocument();
  expect(pendingGets()).toBe(1);
  expect(screen.getAllByRole("alert")).toHaveLength(1);
});

test.each([
  ["the test opens the first source after mount", false],
  ["the first source opens while the stream starts it", true],
])(
  "the shell loads the pending list once, and the stream's first open does not load it again (%s)",
  async (_how, openOnConnect) => {
    transport.openOnConnect = openOnConnect;
    server.pending = [OLD];
    mountShell();
    const source = await sourceAfter(0);

    if (!openOnConnect) act(() => source.onOpen?.());

    await waitFor(() => expect(cached(OLD)?.state).toBe("pending"));
    expect(pendingGets()).toBe(1);
    expect(await screen.findByText(OLD.message)).toBeInTheDocument();
  },
);

// A shell that mounts again while chat is still ready skips bootstrap's hold on the stream
// (`bootstrap` returns at once), so the stream opens inside the effect that starts it. The
// toasts read the list the first mount cached, so that open loads nothing again.
test("a remount with chat already ready opens one source and shows the cached pending list", async () => {
  server.pending = [OLD];
  const router = mountShell();
  await sourceAfter(0);
  await sessionPosted();
  await act(() => router.navigate("/login"));
  eventStream.stop(); // the stream closed; chat keeps its session

  transport.openOnConnect = true;
  const opened = transport.sources.length;
  await act(() => router.navigate("/"));
  await sourceAfter(opened);

  expect(transport.sources.length - opened).toBe(1);
  expect(pendingGets()).toBe(1);
  expect(await screen.findByText(OLD.message)).toBeInTheDocument();
});

test("approval events reach the cache with chat off the stream", async () => {
  server.pending = [OLD];
  mountShell();
  const source = await sourceAfter(0);
  chatStore.disconnect();

  act(() => source.onOpen?.());
  expect(await screen.findByText(OLD.message)).toBeInTheDocument();
  expect(pendingGets()).toBe(1);

  act(() => source.onApprovalRequested?.(requested(NEW)));

  expect(cached(NEW)?.state).toBe("pending");
  expect(await screen.findByText(NEW.message)).toBeInTheDocument();
});

test.each(["lost", "logout"] as const)(
  "a %s session end empties the cached approvals; the next sign-in's shell loads pending once",
  async (how) => {
    const router = mountShell();
    const first = await sourceAfter(0);
    await pendingLoaded();
    act(() => first.onApprovalRequested?.(requested(OLD)));
    expect(await screen.findByText(OLD.message)).toBeInTheDocument();

    server.signedIn = false;
    await act(() => endSession(how, () => router.navigate("/login")));
    expect(screen.getByText("Login page")).toBeInTheDocument();
    expect(cached(OLD)).toBeUndefined();

    // The next sign-in: the shell mounts again and its stream opens.
    server.pending = [NEW];
    server.signedIn = true;
    const opened = transport.sources.length;
    const getsBefore = pendingGets();
    setCurrentUser(USER);
    await act(() => router.navigate("/"));
    const next = await sourceAfter(opened);
    expect(cached(OLD)).toBeUndefined();
    expect(toast(OLD)).not.toBeInTheDocument();

    act(() => next.onOpen?.());

    expect(await screen.findByText(NEW.message)).toBeInTheDocument();
    expect(pendingGets() - getsBefore).toBe(1);
    expect(toast(OLD)).not.toBeInTheDocument();
  },
);

const recentGets = () =>
  fetchMock.mock.calls.filter(([input, init]) =>
    callOf(input, init).startsWith("GET /api/conversations/recent"),
  ).length;

/** No request of the app store's cache is in flight. */
const cacheSettled = () => {
  const { queries, mutations } = appStore.getState().api;
  return [...Object.values(queries), ...Object.values(mutations)].every((e) => e?.status !== "pending");
};

// Review CI-3: the shell starts the stream, and the app store's bridge refetches the sidebar
// list only on an open that follows a drop (Review TECH-2), since the stream does not replay.
test("the shell's first stream open does not refetch the conversation list", async () => {
  server.pending = [OLD];
  mountShell();
  const source = await sourceAfter(0);
  // The session's bind refetches the list; wait until that has landed and nothing is in flight.
  await sessionPosted();
  await waitFor(() => {
    expect(recentGets()).toBeGreaterThan(0);
    expect(cacheSettled()).toBe(true);
  });
  expect(await screen.findByText(OLD.message)).toBeInTheDocument();
  const before = recentGets();

  act(() => source.onOpen?.());
  // Then a drop and a reopen, which refetches the list once. A refetch the first open had
  // started would still be in flight, and RTK Query refetches again after it, so the log
  // would show two; once the cache has settled after the reopen, it shows every one sent.
  act(() => source.onError?.({ closed: false, event: new Event("error") }));
  act(() => source.onOpen?.());
  await waitFor(() => {
    expect(recentGets()).toBeGreaterThan(before);
    expect(cacheSettled()).toBe(true);
  });

  expect(recentGets()).toBe(before + 1);
});

test("after a stream drop, the reopen refetches the conversation list once", async () => {
  mountShell();
  const source = await sourceAfter(0);
  await sessionPosted();
  act(() => source.onOpen?.());
  await waitFor(() => expect(recentGets()).toBeGreaterThan(0));
  const before = recentGets();

  // A transient drop: EventSource reconnects by itself on the same source.
  act(() => source.onError?.({ closed: false, event: new Event("error") }));
  act(() => source.onOpen?.());

  await waitFor(() => expect(recentGets()).toBe(before + 1));
  expect(screen.getByText("Home page")).toBeInTheDocument();
});

describe("bridge_refetch_on_reopen", () => {
  // A conversation switch closes the stream for the rebind and reopens it after. The reopen
  // refetches the pending approvals (an approval_resolved sent meanwhile is lost), but chat
  // registers no reopen tags: the resume's own invalidation is the one list refetch.
  test("a conversation switch refetches the pending list on the reopen and the conversation list only once", async () => {
    server.pending = [OLD];
    mountShell();
    const source = await sourceAfter(0);
    await sessionPosted();
    act(() => source.onOpen?.());
    await waitFor(() => {
      expect(recentGets()).toBeGreaterThan(0);
      expect(cacheSettled()).toBe(true);
    });
    expect(await screen.findByText(OLD.message)).toBeInTheDocument();
    const recentBefore = recentGets();
    const pendingBefore = pendingGets();

    const opened = transport.sources.length;
    await act(() => chatStore.loadConversation("c-other"));
    const reopened = await sourceAfter(opened);
    act(() => reopened.onOpen?.());

    // The reopen's pending-list GET has gone out and nothing is in flight, so every list
    // refetch the switch started has been sent: a reopen refetch of the conversation list
    // that overlapped the resume's would have queued a second one after it.
    await waitFor(() => {
      expect(pendingGets()).toBe(pendingBefore + 1);
      expect(cacheSettled()).toBe(true);
    });
    expect(sent("POST /api/conversations/c-other/resume")).toBe(true);
    expect(recentGets()).toBe(recentBefore + 1);
  });
});
