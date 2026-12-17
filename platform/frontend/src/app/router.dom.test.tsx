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

/* The real route table, guards and app shell in a memory router, under the app's
 * Redux store. The API is stubbed (the client mock, and `fetch` for the server
 * data the RTK Query cache reads) and the heavier pages are stand-ins, so this
 * checks routing and access, not what each screen shows. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ConversationHistoryResponse, Interaction, User } from "@/lib/api/types";

const api = vi.hoisted(() => ({
  login: vi.fn(),
  bootstrap: vi.fn(),
  setupStatus: vi.fn(),
  me: vi.fn(),
  listAuthProviders: vi.fn(),
}));
const logout = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  api,
  logout,
}));
const chat = vi.hoisted(() => ({
  authLost: false,
  openConversationId: null as string | null,
  store: {
    bootstrap: vi.fn(),
    connect: vi.fn(),
    reset: vi.fn(),
    clear: vi.fn(),
    suspendForReauth: vi.fn(),
    loadConversation: vi.fn(),
  },
}));
// The store module itself, since chat's own files import it directly.
vi.mock("@/features/chat/store/chat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/chat/store/chat")>()),
  chatStore: chat.store,
  useAuthLost: () => chat.authLost,
  useOpenConversationId: () => chat.openConversationId,
}));

// Stand-ins for the heavier pages. Workflows counts its mounts, so a test can
// tell a remount (Builder back to Console) from a re-render; Agent Registry
// throws on demand, for the error page.
const pages = vi.hoisted(() => ({ workflowsMounts: 0, registryThrows: false }));
vi.mock("@/pages/PageHome", () => ({ PageHome: () => <p>Home page</p> }));
vi.mock("@/pages/PageWorkflows", async () => {
  const { useState } = await import("react");
  return {
    PageWorkflows: () => {
      const [mount] = useState(() => ++pages.workflowsMounts);
      return <p>Workflows page, mount {mount}</p>;
    },
  };
});
vi.mock("@/pages/PageOrgSettings", () => ({ PageOrgSettings: () => <p>Org settings page</p> }));
const admin = vi.hoisted(() => ({ prefetchAdminUsers: vi.fn() }));
vi.mock("@/features/admin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/admin")>()),
  prefetchAdminUsers: admin.prefetchAdminUsers,
}));
vi.mock("@/pages/PageAgentRegistry", () => ({
  PageAgentRegistry: () => {
    if (pages.registryThrows) throw new Error("boom");
    return <p>Agent Registry page</p>;
  },
}));
vi.mock("@/pages/PageApprovalQueue", () => ({ PageApprovalQueue: () => <p>Approval Queue page</p> }));
vi.mock("@/pages/PageArtifacts", () => ({ PageArtifacts: () => <p>Artifacts page</p> }));
vi.mock("@/pages/PageDataManagement", () => ({ PageDataManagement: () => <p>Data Management page</p> }));
vi.mock("@/pages/PageJobsConsole", () => ({ PageJobsConsole: () => <p>Jobs Console page</p> }));
vi.mock("@/pages/PageProjectManagement", () => ({
  PageProjectManagement: () => <p>Project Management page</p>,
}));

// jsdom has no EventSource; the shell starts the app's event stream once signed in.
const stream = vi.hoisted(() => ({ open: vi.fn(() => () => {}) }));
vi.mock("@/lib/api/events", () => ({ openEventStream: stream.open }));

// jsdom has no matchMedia; the header's theme picker reads it, and the shell
// docks its sidebar at lg, which this matches. LayoutApp.dom.test.tsx covers
// the small-screen shell.
vi.stubGlobal("matchMedia", (query: string) => ({
  matches: query === "(min-width: 1024px)",
  addEventListener() {},
  removeEventListener() {},
}));

/** What GET /api/conversations/recent and GET /api/interactions answer; the sidebar's
 * history and the shell's approval toasts read them from the cache. */
const server = {
  recent: { available: true, conversations: [] } as ConversationHistoryResponse,
  pending: [] as Interaction[],
};
const fetchMock = vi.fn<typeof fetch>(async (input) => {
  const url = new URL((input as Request).url);
  const body =
    url.pathname === "/api/conversations/recent"
      ? server.recent
      : url.pathname === "/api/interactions"
        ? server.pending
        : undefined;
  return new Response(JSON.stringify(body ?? { detail: "Not stubbed" }), {
    status: body ? 200 : 404,
    headers: { "content-type": "application/json" },
  });
});
vi.stubGlobal("fetch", fetchMock);

const { setCurrentUser } = await import("@/features/auth");
const { routes } = await import("./router.tsx");
const { keepStartupLoader } = await import("./startupLoaderMarkup");
const { ApiError } = await import("@/lib/api/client");
const { appStore } = await import("@/lib/api/store");
const { baseApi } = await import("@/lib/api/baseApi");
const { eventStream } = await import("@/lib/api/stream");
const { approvalsApi } = await import("@/features/user-approval");
const USER: User = { identifier: "someone", role: "user", provider: "local" };
const ADMIN: User = { ...USER, role: "admin" };

function open(url: string) {
  const router = createMemoryRouter(routes, { initialEntries: [url] });
  // The app's own store, as App.tsx provides it: the chat store dispatches to it too.
  render(
    <Provider store={appStore}>
      <RouterProvider router={router} />
    </Provider>,
  );
  return router;
}

beforeEach(() => {
  vi.clearAllMocks();
  // The docked sidebar's collapsed choice is saved there
  localStorage.clear();
  chat.authLost = false;
  chat.openConversationId = null;
  pages.workflowsMounts = 0;
  pages.registryThrows = false;
  setCurrentUser(null);
  api.setupStatus.mockResolvedValue({ needs_setup: false });
  api.me.mockRejectedValue(new ApiError(401, "Not authenticated"));
  api.listAuthProviders.mockResolvedValue([]);
  server.recent = { available: true, conversations: [] };
  server.pending = [];
});

// The app's store and its event stream are module state: each test starts with an empty cache.
afterEach(() => {
  keepStartupLoader(document.createElement("div"));
  eventStream.stop();
  appStore.dispatch(baseApi.util.resetApiState());
});

test("a deep link opens that page, with its nav item current and its title", async () => {
  setCurrentUser(USER);
  open("/workflows");

  expect(await screen.findByText(/^Workflows page/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Workflows" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("heading", { level: 1, name: "Workflows" })).toBeInTheDocument();
});

test("a signed-out deep link goes through Login, then lands on the page", async () => {
  const router = open("/agent-registry");

  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(router.state.location.search).toBe("?next=%2Fagent-registry");

  // What Login does on success, without driving the form
  setCurrentUser(USER);
  await router.navigate("/login?next=%2Fagent-registry");
  expect(await screen.findByText("Agent Registry page")).toBeVisible();
  expect(router.state.location.pathname).toBe("/agent-registry");
});

test("a fresh install goes to Setup", async () => {
  api.setupStatus.mockResolvedValue({ needs_setup: true });
  const router = open("/workflows");
  expect(await screen.findByRole("heading", { name: /admin/i })).toBeVisible();
  expect(router.state.location.pathname).toBe("/setup");
});

test("a non-admin opening Org settings is sent Home and never sees it", async () => {
  setCurrentUser(USER);
  const router = open("/org-settings");
  expect(await screen.findByText("Home page")).toBeVisible();
  expect(router.state.location.pathname).toBe("/");
  expect(screen.queryByText("Org settings page")).not.toBeInTheDocument();
  // The users list is only loaded once the guard has let the visitor in
  expect(admin.prefetchAdminUsers).not.toHaveBeenCalled();
});

test("an admin can open Org settings, and its users list starts loading before the page renders", async () => {
  setCurrentUser(ADMIN);
  open("/org-settings");
  expect(await screen.findByText("Org settings page")).toBeVisible();
  expect(admin.prefetchAdminUsers).toHaveBeenCalledTimes(1);
});

test("every signed-in user sees Project settings in the sidebar, and it opens on its first tab", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  const router = open("/");
  await screen.findByText("Home page");
  // Not an admin, so no Org settings link, but Project settings is there
  expect(screen.queryByRole("link", { name: "Org settings" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("link", { name: "Project settings" }));
  expect(await screen.findByRole("tab", { name: "Members & roles" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(router.state.location.pathname).toBe("/project-settings/members");
  expect(screen.getByRole("link", { name: "Project settings" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("heading", { level: 1, name: "Project settings" })).toBeInTheDocument();
});

test("an admin sees Project settings just above Org settings at the bottom of the sidebar", async () => {
  setCurrentUser(ADMIN);
  open("/");
  await screen.findByText("Home page");
  const settings = screen.getByRole("link", { name: "Project settings" });
  const adminLink = screen.getByRole("link", { name: "Org settings" });
  expect(settings.nextElementSibling).toBe(adminLink);
});

test.each([
  ["/admin", "/org-settings"],
  ["/admin?tab=signing-keys", "/org-settings/signing-keys"],
])("an old %s link goes to Org settings (%s)", async (from, to) => {
  setCurrentUser(ADMIN);
  const router = open(from);
  expect(await screen.findByText("Org settings page")).toBeVisible();
  expect(router.state.location.pathname).toBe(to);
  expect(router.state.location.search).toBe("");
});

test("a tab in Org settings' path opens Org settings", async () => {
  setCurrentUser(ADMIN);
  open("/org-settings/signing-keys");
  expect(await screen.findByText("Org settings page")).toBeVisible();
  expect(screen.getByRole("link", { name: "Org settings" })).toHaveAttribute("aria-current", "page");
});

test("an unknown URL shows Not Found inside the shell", async () => {
  setCurrentUser(USER);
  open("/no-such-page");
  expect(await screen.findByRole("heading", { name: "This page does not exist" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Go to Home" })).toHaveAttribute("href", "/");
});

test("sidebar links change the URL, back returns, and Home stays mounted while hidden", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  const router = open("/");
  const home = await screen.findByText("Home page");

  await user.click(screen.getByRole("link", { name: "Workflows" }));
  expect(router.state.location.pathname).toBe("/workflows");
  expect(await screen.findByText(/^Workflows page/)).toBeVisible();
  // jsdom has no Tailwind CSS, so check the class that hides it
  expect(home).toBeInTheDocument();
  expect(home.parentElement).toHaveClass("hidden");

  await act(() => router.navigate(-1));
  expect(router.state.location.pathname).toBe("/");
  // Home's text never leaves the page, so wait for the class, not the text
  await waitFor(() => expect(home.parentElement).not.toHaveClass("hidden"));
  expect(screen.getByText("Home page")).toBe(home);
});

test("logging out returns to Login", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  logout.mockResolvedValue(undefined);
  const router = open("/workflows");
  await screen.findByText(/^Workflows page/);

  await user.click(screen.getByRole("button", { name: "Log out" }));
  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(logout).toHaveBeenCalledOnce();
  expect(router.state.location.pathname).toBe("/login");
});

const SECTIONS = [
  { url: "/", link: "Home", title: "Home", body: "Home page" },
  { url: "/agent-registry", link: "Agent Registry", title: "Agent Registry", body: "Agent Registry page" },
  { url: "/workflows", link: "Workflows", title: "Workflows", body: /^Workflows page/ },
  { url: "/approval-queue", link: "Approval Queue", title: "Approval Queue", body: "Approval Queue page" },
  { url: "/artifacts", link: "Artifacts", title: "Artifacts", body: "Artifacts page" },
  {
    url: "/project-management",
    link: "Project Management",
    title: "Project Management",
    body: "Project Management page",
  },
  {
    url: "/data-management",
    link: "Data Management",
    title: "Data Management",
    body: "Data Management page",
  },
  { url: "/jobs-console", link: "Jobs Console", title: "Jobs Console", body: "Jobs Console page" },
  { url: "/org-settings", link: "Org settings", title: "Org settings", body: "Org settings page" },
];

test.each(SECTIONS)(
  "$url opens $link, marks it current, and titles the page",
  async ({ url, link, title, body }) => {
    setCurrentUser(ADMIN);
    open(url);

    expect(await screen.findByText(body)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: link })).toHaveAttribute("aria-current", "page");
    for (const other of SECTIONS.filter((s) => s.link !== link)) {
      expect(screen.getByRole("link", { name: other.link })).not.toHaveAttribute("aria-current");
    }
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByText(title)).toHaveAttribute("aria-current", "page");
  },
);

test("forward returns to the page that back left", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  const router = open("/");
  await screen.findByText("Home page");

  await user.click(screen.getByRole("link", { name: "Approval Queue" }));
  await screen.findByText("Approval Queue page");
  await router.navigate(-1);
  expect(router.state.location.pathname).toBe("/");
  await router.navigate(1);
  expect(router.state.location.pathname).toBe("/approval-queue");
  expect(await screen.findByText("Approval Queue page")).toBeInTheDocument();
});

test("clicking Workflows again remounts it, so the Builder returns to the Console", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  open("/workflows");
  expect(await screen.findByText("Workflows page, mount 1")).toBeInTheDocument();

  await user.click(screen.getByRole("link", { name: "Workflows" }));
  expect(await screen.findByText("Workflows page, mount 2")).toBeInTheDocument();
});

test("clicking another section does not remount the page it leaves to", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  open("/approval-queue");
  await screen.findByText("Approval Queue page");

  await user.click(screen.getByRole("link", { name: "Workflows" }));
  expect(await screen.findByText("Workflows page, mount 1")).toBeInTheDocument();
});

test("New Chat goes Home and starts a fresh conversation", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  const router = open("/workflows");
  await screen.findByText(/^Workflows page/);

  await user.click(screen.getByRole("button", { name: "New Chat" }));
  expect(router.state.location.pathname).toBe("/");
  expect(chat.store.reset).toHaveBeenCalledOnce();
});

test("the collapsed sidebar's new-chat button also goes Home", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  const router = open("/workflows");
  await screen.findByText(/^Workflows page/);

  await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
  await user.click(screen.getByRole("button", { name: "New chat" }));
  expect(router.state.location.pathname).toBe("/");
  expect(chat.store.reset).toHaveBeenCalledOnce();
});

test("opening a past conversation from the history goes Home", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  server.recent = {
    available: true,
    conversations: [
      {
        conversation_id: "c-1",
        title: "Corrosion study",
        query: "",
        status: "done",
        timestamp: "",
        pending: false,
      },
    ],
  };
  const router = open("/workflows");

  await user.click(await screen.findByRole("button", { name: "Corrosion study" }));
  expect(router.state.location.pathname).toBe("/");
  expect(chat.store.loadConversation).toHaveBeenCalledWith("c-1");
});

test("signing back in after a lost session opens the event stream again", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  const router = open("/approval-queue");
  await screen.findByText("Approval Queue page");
  // LayoutApp opens the stream in an effect, which can run after the page's
  // text is in the DOM, so wait for the call rather than check it once (PPLT-726)
  await waitFor(() => expect(stream.open).toHaveBeenCalled());

  // The stream found the session gone: the shell ends it and goes to Login.
  chat.authLost = true;
  await act(() => router.navigate("/approval-queue?lost"));
  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
  chat.authLost = false;
  const opensBeforeSignIn = stream.open.mock.calls.length;

  api.login.mockResolvedValue(USER);
  await user.type(screen.getByRole("textbox", { name: "Username" }), "someone");
  await user.type(screen.getByLabelText("Password"), "the-password");
  await user.click(screen.getByRole("button", { name: "Sign in" }));

  expect(await screen.findByText("Approval Queue page")).toBeInTheDocument();
  await waitFor(() => expect(stream.open.mock.calls.length).toBeGreaterThan(opensBeforeSignIn));
});

test("a lost session goes to Login, remembering the page", async () => {
  setCurrentUser(USER);
  chat.authLost = true;
  const router = open("/approval-queue?tab=open");

  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(chat.store.suspendForReauth).toHaveBeenCalled();
  expect(router.state.location.pathname).toBe("/login");
  expect(router.state.location.search).toBe(`?next=${encodeURIComponent("/approval-queue?tab=open")}`);
});

test("logging out still returns to Login when the server call fails", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  logout.mockRejectedValue(new Error("offline"));
  const router = open("/");
  await screen.findByText("Home page");

  await user.click(screen.getByRole("button", { name: "Log out" }));
  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(logout).toHaveBeenCalledOnce();
  expect(chat.store.clear).toHaveBeenCalledOnce();
  expect(router.state.location.pathname).toBe("/login");
});

test("the settings panel opens from the user menu and closes", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  open("/");
  await screen.findByText("Home page");
  const panel = screen.getByRole("heading", { name: "Settings" }).closest("aside");

  expect(panel).toHaveClass("w-0");
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(panel).toHaveClass("w-64");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(panel).toHaveClass("w-0");
});

test("a page that throws shows the error page, never a blank screen", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  setCurrentUser(USER);
  pages.registryThrows = true;
  open("/agent-registry");

  expect(await screen.findByRole("heading", { name: "Something went wrong" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Reload" })).toBeEnabled();
});

/** Keeps the loader markup index.html puts in #root, as main.tsx does. */
function keepIndexHtmlLoader() {
  const html = readFileSync(path.resolve(import.meta.dirname, "../../index.html"), "utf8");
  keepStartupLoader(new DOMParser().parseFromString(html, "text/html").getElementById("root")!);
}

test("the loader stays up while the sign-in checks run, then gives way to the first screen", async () => {
  keepIndexHtmlLoader();
  let answer!: (error: Error) => void;
  api.me.mockReturnValue(new Promise((_, reject) => (answer = reject)));
  open("/");

  const status = await screen.findByRole("status");
  expect(status).toHaveTextContent("Starting Prometheus");
  // Its animations carry on from where index.html's copy was, not from the start
  expect(status.closest<HTMLElement>("[style]")?.style.getPropertyValue("--t")).toMatch(/^-\d/);

  await act(async () => answer(new ApiError(401, "Not authenticated")));
  expect(await screen.findByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(screen.queryByText("Starting Prometheus")).not.toBeInTheDocument();
});

test("the error page replaces the loader too", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  keepIndexHtmlLoader();
  setCurrentUser(USER);
  pages.registryThrows = true;
  open("/agent-registry");

  expect(await screen.findByRole("heading", { name: "Something went wrong" })).toBeVisible();
  expect(screen.queryByText("Starting Prometheus")).not.toBeInTheDocument();
});

test("signing in on the Login form opens the page it was sent from", async () => {
  const user = userEvent.setup();
  api.login.mockResolvedValue(USER);
  const router = open("/approval-queue");

  await user.type(await screen.findByRole("textbox", { name: "Username" }), "someone");
  await user.type(screen.getByLabelText("Password"), "the-password");
  await user.click(screen.getByRole("button", { name: "Sign in" }));

  expect(await screen.findByText("Approval Queue page")).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/approval-queue");
});

test("finishing Setup opens Home", async () => {
  const user = userEvent.setup();
  api.setupStatus.mockResolvedValue({ needs_setup: true });
  api.bootstrap.mockResolvedValue({ ...USER, role: "admin" });
  const router = open("/setup");

  await user.type(await screen.findByRole("textbox", { name: "Username" }), "admin");
  await user.type(screen.getByLabelText("Password"), "the-password");
  await user.type(screen.getByLabelText("Confirm password"), "the-password");
  await user.click(screen.getByRole("button", { name: "Create admin account" }));

  expect(await screen.findByText("Home page")).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/");
});

/** Waits until the shell's toasts have loaded the pending list, so the seed lands on a loaded
 * list rather than on one that a GET still out will merge over. */
const pendingLoaded = () =>
  waitFor(() =>
    expect(approvalsApi.endpoints.listPendingInteractions.select()(appStore.getState()).isSuccess).toBe(true),
  );

test("a pending approval for another conversation shows a toast that opens it on Home", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  const router = open("/workflows");
  await screen.findByText(/^Workflows page/);

  await pendingLoaded();

  await act(() =>
    appStore.dispatch(
      approvalsApi.util.upsertQueryData("listPendingInteractions", undefined, [
        {
          id: "ia_1",
          kind: "approval",
          conversation_id: "conv-other",
          task_id: "t1",
          agent: "thermal-agent",
          skill: "run",
          message: "Delete 3 files?",
          state: "pending",
          created_at: "2026-12-01T00:00:00Z",
          expires_at: "2099-12-01T00:15:00Z",
        },
      ]),
    ),
  );
  const toast = await screen.findByRole("alert");
  expect(toast).toHaveTextContent("thermal-agent asks for your approval");

  await user.click(within(toast).getByRole("button", { name: "Open conversation" }));
  expect(router.state.location.pathname).toBe("/");
  expect(chat.store.loadConversation).toHaveBeenCalledWith("conv-other");
});

test("a toast for the conversation already open just goes Home, without reloading it", async () => {
  const user = userEvent.setup();
  setCurrentUser(USER);
  chat.openConversationId = "conv-open";
  const router = open("/workflows");
  await screen.findByText(/^Workflows page/);

  await pendingLoaded();

  await act(() =>
    appStore.dispatch(
      approvalsApi.util.upsertQueryData("listPendingInteractions", undefined, [
        {
          id: "ia_2",
          kind: "approval",
          conversation_id: "conv-open",
          task_id: "t1",
          agent: "thermal-agent",
          skill: "run",
          message: "Delete 3 files?",
          state: "pending",
          created_at: "2026-12-01T00:00:00Z",
          expires_at: "2099-12-01T00:15:00Z",
        },
      ]),
    ),
  );
  await user.click(
    within(await screen.findByRole("alert")).getByRole("button", { name: "Open conversation" }),
  );
  expect(router.state.location.pathname).toBe("/");
  expect(chat.store.loadConversation).not.toHaveBeenCalled();
});
