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

/* The app shell at each breakpoint (Figma Small screens, PPLT-299): from lg the
 * sidebar docks and its choice is saved; below lg the nav and Home's status
 * panel are drawers that start closed, open one at a time, and close on their
 * X, Escape, a nav item or a chat. Chat, the history list and the panel's
 * contents are stand-ins. jsdom loads no CSS, so a closed drawer is checked by
 * its class; e2e/smallScreens.spec.ts checks what a browser shows. */
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

// The window width, as matchMedia reports it. Changing it tells the listeners.
const viewport = vi.hoisted(() => ({ width: 1280, listeners: new Set<() => void>() }));
function setWidth(width: number) {
  viewport.width = width;
  act(() => viewport.listeners.forEach((l) => l()));
}
vi.stubGlobal("matchMedia", (query: string) => {
  const min = Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? NaN);
  return {
    get matches() {
      return Number.isNaN(min) ? false : viewport.width >= min;
    },
    media: query,
    addEventListener: (_: string, l: () => void) => viewport.listeners.add(l),
    removeEventListener: (_: string, l: () => void) => viewport.listeners.delete(l),
  };
});

vi.mock("@/features/chat", () => ({
  // Its add menu's "Browse all workflows…", which the shell opens the Workflow Console for
  Chat: ({ onBrowseWorkflows }: { onBrowseWorkflows?: () => void }) => (
    <>
      <p>chat</p>
      <button onClick={onBrowseWorkflows}>Browse all workflows…</button>
      <textarea id="chat-composer" aria-label="Message" />
    </>
  ),
  CHAT_COMPOSER_ID: "chat-composer",
  ChatHistory: ({
    onOpenConversation,
    onNewChat,
  }: {
    onOpenConversation: () => void;
    onNewChat: () => void;
  }) => (
    <div>
      <button onClick={onNewChat}>New Chat</button>
      <button onClick={onOpenConversation}>Corrosion study</button>
    </div>
  ),
  ChatTypeSelect: () => null,
  chatProfileName: () => "",
  chatStore: { bootstrap: vi.fn(), connect: vi.fn(), reset: vi.fn(), loadConversation: vi.fn() },
  useAuthLost: () => false,
  useChatType: () => ["default", () => {}],
  useChatState: () => ({ items: [], resumingConversationId: null }),
  useOpenConversationId: () => null,
}));
// The stand-in panel's "Reveal" button is what an upload line clicked in the
// chat does; it sits outside the drawer, in the chat, so a closed drawer
// doesn't hide it.
vi.mock("@/features/dashboard/StatusPanel", async () => {
  const { createPortal } = await import("react-dom");
  return {
    StatusPanel: ({ onClose, onReveal }: { onClose?: () => void; onReveal?: () => void }) => (
      <div>
        <p>status panel</p>
        {onClose && <button onClick={onClose}>Close status panel</button>}
        {onReveal && createPortal(<button onClick={onReveal}>Open plot.png</button>, document.body)}
      </div>
    ),
  };
});
vi.mock("@/features/user-approval", () => ({ ApprovalToasts: () => null }));
// The shell starts the app's event stream; jsdom has no EventSource.
// LayoutApp.stream.dom.test.tsx drives the stream with the real stores.
vi.mock("@/lib/api/events", () => ({ openEventStream: () => () => {} }));

const { LayoutApp } = await import("./LayoutApp");
const { FOCUS_COMPOSER } = await import("@/app/paths");
const { setCurrentUser } = await import("@/features/auth");
const { SIDEBAR_STORAGE_KEY } = await import("@/features/shell/store/sidebar");
const { PLACEHOLDER_BRANDING } = await import("@/features/shell/store/branding");

function open(url = "/") {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <LayoutApp />,
        children: [
          { index: true, element: null },
          { path: "workflows", element: <p>Workflows page</p> },
          { path: "admin", element: <p>Admin page</p> },
        ],
      },
    ],
    { initialEntries: [url] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

const navDrawer = () => screen.getByRole("dialog", { hidden: true, name: "Navigation" });
const statusDrawer = () => screen.getByRole("dialog", { hidden: true, name: "Status panel" });
const menuButton = () => screen.getByRole("button", { name: "Open navigation" });
// Its name flips between Open and Close, so find it by the panel it controls
const panelButton = () => document.querySelector<HTMLElement>('header [aria-controls="home-status-panel"]')!;
const isOpen = (el: HTMLElement) => el.classList.contains("visible");

beforeEach(() => {
  localStorage.clear();
  viewport.width = 1280;
  setCurrentUser({ identifier: "someone", role: "admin", provider: "local" });
});

test("from lg the sidebar docks with its collapse toggle, and there is no menu or panel button", () => {
  open();
  expect(screen.getByRole("complementary", { name: "Navigation" })).toHaveClass("w-64");
  expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Open navigation" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Open status panel" })).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog", { hidden: true })).not.toBeInTheDocument();
});

test("a run from the Workflow Console opens Home with focus in the message box; a plain visit doesn't move it", async () => {
  const router = open("/workflows");
  await act(() => router.navigate("/"));
  expect(screen.getByRole("textbox", { name: "Message" })).not.toHaveFocus();

  await act(() => router.navigate("/workflows"));
  await act(() => router.navigate("/", { state: FOCUS_COMPOSER }));
  expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
});

test("the chat's Browse all workflows… opens the Workflow Console", async () => {
  const user = userEvent.setup();
  const router = open();
  await user.click(screen.getByRole("button", { name: "Browse all workflows…" }));
  expect(router.state.location.pathname).toBe("/workflows");
  expect(screen.getByText("Workflows page")).toBeInTheDocument();
});

test("from lg the sidebar's collapsed choice is saved, and a reload starts collapsed", async () => {
  const user = userEvent.setup();
  open();
  await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
  expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("false");
  expect(screen.getByRole("complementary", { name: "Navigation" })).toHaveClass("w-16");

  cleanup();
  open();
  expect(screen.getByRole("complementary", { name: "Navigation" })).toHaveClass("w-16");
});

test("from lg, with localStorage blocked, the sidebar starts expanded and still collapses for the page", async () => {
  const user = userEvent.setup();
  const blocked = () => {
    throw new DOMException("blocked", "SecurityError");
  };
  const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
  const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
  try {
    open();
    expect(screen.getByRole("complementary", { name: "Navigation" })).toHaveClass("w-64");
    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByRole("complementary", { name: "Navigation" })).toHaveClass("w-16");
  } finally {
    getItem.mockRestore();
    setItem.mockRestore();
  }
});

test.each([
  ["a phone", 375],
  ["a tablet", 768],
])("on %s the nav starts closed, even with an expanded sidebar saved", (_, width) => {
  localStorage.setItem(SIDEBAR_STORAGE_KEY, "true");
  viewport.width = width;
  open();
  expect(screen.queryByRole("complementary", { name: "Navigation" })).not.toBeInTheDocument();
  expect(isOpen(navDrawer())).toBe(false);
  expect(menuButton()).toHaveAttribute("aria-expanded", "false");
  expect(menuButton()).toHaveAttribute("aria-controls", navDrawer().id);
  // No collapse rail below lg
  expect(screen.queryByRole("button", { name: /^(Collapse|Expand) sidebar$/ })).not.toBeInTheDocument();
});

test("below lg the menu button opens the nav, focusing its first item, and the X closes it back to the button", async () => {
  const user = userEvent.setup();
  viewport.width = 375;
  open();
  await user.click(menuButton());
  expect(isOpen(navDrawer())).toBe(true);
  expect(navDrawer()).toHaveAttribute("aria-modal", "true");
  expect(menuButton()).toHaveAttribute("aria-expanded", "true");
  expect(within(navDrawer()).getByRole("link", { name: "Home" })).toHaveFocus();

  await user.click(within(navDrawer()).getByRole("button", { name: "Close navigation" }));
  expect(isOpen(navDrawer())).toBe(false);
  expect(menuButton()).toHaveFocus();
});

test("below lg Escape closes the nav", async () => {
  const user = userEvent.setup();
  viewport.width = 768;
  open();
  await user.click(menuButton());
  await user.keyboard("{Escape}");
  expect(isOpen(navDrawer())).toBe(false);
  expect(menuButton()).toHaveFocus();
});

// The project switcher's menu sits in the nav drawer: its Escape is the menu's,
// as a chat's options menu's is (review-panel FE-2), so the drawer stays open.
test("below lg Escape on the open project menu closes only the menu, back to the switcher", async () => {
  const user = userEvent.setup();
  viewport.width = 375;
  open();
  await user.click(menuButton());
  const switcher = within(navDrawer()).getByRole("button", { name: /Switch project$/ });
  await user.click(switcher);
  expect(screen.getByRole("menu", { name: "Projects" })).toBeInTheDocument();

  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu", { name: "Projects" })).not.toBeInTheDocument();
  expect(switcher).toHaveFocus();
  expect(isOpen(navDrawer())).toBe(true);

  // With the menu shut, Escape is the drawer's again
  await user.keyboard("{Escape}");
  expect(isOpen(navDrawer())).toBe(false);
});

test("below lg choosing a nav item closes the nav and goes there", async () => {
  const user = userEvent.setup();
  viewport.width = 375;
  const router = open();
  await user.click(menuButton());
  await user.click(within(navDrawer()).getByRole("link", { name: "Workflows" }));
  expect(router.state.location.pathname).toBe("/workflows");
  expect(isOpen(navDrawer())).toBe(false);
});

test.each(["Corrosion study", "New Chat"])(
  "below lg choosing %s in the history closes the nav and goes Home",
  async (name) => {
    const user = userEvent.setup();
    viewport.width = 375;
    const router = open("/workflows");
    await user.click(menuButton());
    await user.click(within(navDrawer()).getByRole("button", { name }));
    expect(router.state.location.pathname).toBe("/");
    expect(isOpen(navDrawer())).toBe(false);
  },
);

// The tagline is the project's branding (BrandHeader), whatever it's set to
const TAGLINE = PLACEHOLDER_BRANDING.projectTagline;

test("below lg the drawer keeps the tagline, Chat History, Project settings and Org settings", async () => {
  const user = userEvent.setup();
  viewport.width = 375;
  open();
  await user.click(menuButton());
  expect(within(navDrawer()).getByText(TAGLINE)).toBeInTheDocument();
  expect(within(navDrawer()).getByRole("button", { name: "Corrosion study" })).toBeInTheDocument();
  expect(within(navDrawer()).getByRole("link", { name: "Project settings" })).toBeInTheDocument();
  expect(within(navDrawer()).getByRole("link", { name: "Org settings" })).toBeInTheDocument();
});

test("from lg the tagline shows while expanded and the icon rail drops it", async () => {
  const user = userEvent.setup();
  open();
  expect(screen.getByText(TAGLINE)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
  expect(screen.queryByText(TAGLINE)).not.toBeInTheDocument();
});

test("below lg on Home the panel button opens the status panel, and the nav and panel are never open together", async () => {
  const user = userEvent.setup();
  viewport.width = 768;
  open();
  expect(panelButton()).toHaveAttribute("aria-controls", statusDrawer().id);
  expect(isOpen(statusDrawer())).toBe(false);

  await user.click(panelButton());
  expect(isOpen(statusDrawer())).toBe(true);
  expect(panelButton()).toHaveAttribute("aria-expanded", "true");

  // The panel is modal, so the menu button is reached by its click handler here
  await user.click(menuButton());
  expect(isOpen(navDrawer())).toBe(true);
  expect(isOpen(statusDrawer())).toBe(false);

  await user.click(panelButton());
  expect(isOpen(statusDrawer())).toBe(true);
  expect(isOpen(navDrawer())).toBe(false);
});

test("below lg the status panel closes on its X and on Escape, back to the panel button", async () => {
  const user = userEvent.setup();
  viewport.width = 375;
  open();
  await user.click(panelButton());
  await user.click(within(statusDrawer()).getByRole("button", { name: "Close status panel" }));
  expect(isOpen(statusDrawer())).toBe(false);
  expect(panelButton()).toHaveFocus();

  await user.click(panelButton());
  await user.keyboard("{Escape}");
  expect(isOpen(statusDrawer())).toBe(false);
  expect(panelButton()).toHaveFocus();
});

test("below lg the status panel asking to reveal itself opens its drawer, and closes the nav", async () => {
  const user = userEvent.setup();
  viewport.width = 375;
  open();
  expect(isOpen(statusDrawer())).toBe(false);

  await user.click(screen.getByRole("button", { name: "Open plot.png" }));
  expect(isOpen(statusDrawer())).toBe(true);
  expect(panelButton()).toHaveAttribute("aria-expanded", "true");

  // Only one drawer at a time, however the panel opens
  await user.click(menuButton());
  expect(isOpen(statusDrawer())).toBe(false);
  await user.click(screen.getByRole("button", { name: "Open plot.png" }));
  expect(isOpen(statusDrawer())).toBe(true);
  expect(isOpen(navDrawer())).toBe(false);
});

test("from lg the docked panel has no drawer to reveal", () => {
  open();
  expect(screen.queryByRole("button", { name: "Open plot.png" })).not.toBeInTheDocument();
});

test("the panel button is on Home only", () => {
  viewport.width = 768;
  open("/workflows");
  expect(screen.queryByRole("button", { name: "Open status panel" })).not.toBeInTheDocument();
});

test("crossing lg closes an open drawer and docks the sidebar as saved", async () => {
  const user = userEvent.setup();
  viewport.width = 768;
  open();
  await user.click(menuButton());
  expect(isOpen(navDrawer())).toBe(true);

  setWidth(1280);
  expect(screen.getByRole("complementary", { name: "Navigation" })).toHaveClass("w-64");
  expect(screen.queryByRole("dialog", { hidden: true, name: "Navigation" })).not.toBeInTheDocument();

  setWidth(768);
  expect(isOpen(navDrawer())).toBe(false);
});

// The settings drawer (PPLT-688) stays mounted, because it holds the confirmed
// settings, so while closed it's inert: out of the Tab order and the
// accessibility tree. jsdom doesn't apply inert, so this checks the attribute;
// the e2e screen scans check what a browser does with it.
const settingsDrawer = () => screen.getByRole("complementary", { hidden: true, name: "Settings" });

test("the settings drawer is inert until it's opened, and focus moves into it", async () => {
  const user = userEvent.setup();
  open();
  expect(settingsDrawer()).toHaveAttribute("inert");
  expect(settingsDrawer()).toHaveClass("w-0");

  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(settingsDrawer()).not.toHaveAttribute("inert");
  expect(settingsDrawer()).toHaveClass("w-64");
  expect(within(settingsDrawer()).getByRole("heading", { name: "Settings" })).toHaveFocus();
});

test.each(["Cancel", "Confirm"])(
  "%s closes the settings drawer and focus goes back to the account menu",
  async (action) => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Settings" }));

    await user.click(within(settingsDrawer()).getByRole("button", { name: action }));
    expect(settingsDrawer()).toHaveAttribute("inert");
    // Not the menu's Settings item: the menu closes once focus leaves it, so the item is hidden
    expect(screen.getByRole("button", { name: /^Account: / })).toHaveFocus();
  },
);

test("closing the settings drawer leaves focus alone when it's already outside the drawer", async () => {
  const user = userEvent.setup();
  open();
  const opener = screen.getByRole("button", { name: "Settings" });
  await user.click(opener);
  // The menu's Settings item toggles the drawer, and focus is on it, not in the drawer
  await user.click(opener);
  expect(settingsDrawer()).toHaveAttribute("inert");
  expect(opener).toHaveFocus();
});
