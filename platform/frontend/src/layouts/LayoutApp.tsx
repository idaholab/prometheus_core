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

import { Fragment, useEffect, useRef, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { logout } from "@/lib/api/client";
import { eventStream } from "@/lib/api/stream";
import {
  CHAT_COMPOSER_ID,
  chatProfileName,
  chatStore,
  ChatHistory,
  useAuthLost,
  useChatType,
  useOpenConversationId,
} from "@/features/chat";
import { ApprovalToasts } from "@/features/user-approval";
import { STATUS_PANEL_ID } from "@/features/dashboard";
import {
  ACCOUNT_MENU_ID,
  Header,
  LeftPanel,
  NAV_DRAWER_ID,
  navLabel,
  SettingsPanel,
  useSidebarOpen,
} from "@/features/shell";
import { endSession } from "@/app/endSession";
import { loginPathFor, NAV_PATHS, navIdForPath, PATHS, wantsComposerFocus } from "@/app/paths";
import { LEAVE_WITHOUT_ASKING } from "@/components/ui/SaveBar";
import { LG_QUERY, useMediaQuery } from "@/lib/useMediaQuery";
import { PageHome } from "@/pages/PageHome";

/** The drawer open below lg; only one at a time. */
type OpenDrawer = "nav" | "status" | null;

/**
 * The signed-in app shell: the sidebar, the header, the settings panel, and
 * the current route's page in the middle. Every signed-in route renders inside
 * it, behind the requireUser guard.
 *
 * Home is rendered here rather than through the outlet, and only hidden while
 * another section is showing, so Chat keeps its scroll position and any
 * streaming reply across navigation.
 *
 * From lg up the sidebar docks and pushes the page, and its expanded or
 * collapsed choice is saved. Below lg (Figma Small screens) the page uses the
 * full width: the header opens the nav, and on Home the status panel, as
 * drawers over it. Only one is open at a time, both start closed, and neither
 * is remembered.
 */
export function LayoutApp() {
  const location = useLocation();
  const navigate = useNavigate();
  const navId = navIdForPath(location.pathname);
  // Bumped on every sidebar click. Workflows is keyed by it, so clicking
  // Workflows from the Builder returns to the Console. PPLT-240 replaces this
  // with a Builder URL.
  const [navCount, setNavCount] = useState(0);
  const docked = useMediaQuery(LG_QUERY);
  const [sidebarOpen, setSidebarOpen] = useSidebarOpen();
  const [drawer, setDrawer] = useState<OpenDrawer>(null);
  const [rightOpen, setRightOpen] = useState(false);
  const settingsRef = useRef<HTMLElement>(null);
  const closeDrawer = () => setDrawer(null);
  const toggleDrawer = (which: Exclude<OpenDrawer, null>) =>
    setDrawer((open) => (open === which ? null : which));

  // Opening the settings drawer moves focus to its heading, so keyboard and
  // screen reader users land in it. Closing it makes it inert, which would
  // strand focus on a control nobody can see, so focus goes back to the
  // account menu's button. The menu's Settings item that opened the drawer
  // is hidden by then, because the menu closes when focus leaves it.
  useEffect(() => {
    // The drawer is always rendered, so its ref is set by the time this runs
    const drawer = settingsRef.current!;
    if (rightOpen) {
      drawer.querySelector<HTMLElement>("h3")!.focus();
      return;
    }
    if (drawer.contains(document.activeElement)) document.getElementById(ACCOUNT_MENU_ID)!.focus();
  }, [rightOpen]);

  // Crossing lg, or leaving Home (the only page with a status panel), closes
  // any drawer, so the next one below lg starts closed again. Closed during
  // render, so a drawer never shows for a frame after the change.
  const onHome = navId === "home";
  const [drawerFor, setDrawerFor] = useState({ docked, onHome });
  if (drawerFor.docked !== docked || drawerFor.onHome !== onHome) {
    setDrawerFor({ docked, onHome });
    setDrawer(null);
  }
  // A run from the Workflow Console opens Home with focus in the message box, as the
  // console that held it goes away. Home shows by the time effects run; once per visit.
  const focusComposer = onHome && wantsComposerFocus(location.state);
  useEffect(() => {
    if (focusComposer) document.getElementById(CHAT_COMPOSER_ID)?.focus();
  }, [focusComposer, location.key]);

  const [chatType] = useChatType();
  const authLost = useAuthLost();
  const conversationId = useOpenConversationId();

  // Load config + create a session, subscribe chat to the SSE stream, then
  // open it. The profile is chosen once at session start from the local
  // chat-type toggle. All three calls are idempotent and self-guarding
  // (chatStore.bootstrap checks `ready`, connect() checks for a subscription,
  // eventStream.start() for an open stream), so there is no ref guard: a ref
  // survives Fast Refresh while the store's state does not, and that mismatch
  // left the UI permanently not-ready.
  useEffect(() => {
    void chatStore.bootstrap(chatProfileName(chatType));
    chatStore.connect();
    eventStream.start();
  }, [chatType]);

  // The event stream closed and /api/auth/me confirmed the session is gone
  // (24h cookie TTL, so an overnight tab hits this). Ask for credentials, then
  // come back to this page.
  useEffect(() => {
    if (!authLost) return;
    void endSession("lost", () =>
      navigate(loginPathFor(location.pathname + location.search), {
        replace: true,
        state: LEAVE_WITHOUT_ASKING,
      }),
    );
  }, [authLost, navigate, location.pathname, location.search]);

  const handleLogout = async () => {
    try {
      await logout();
    } catch {
      /* clear client state regardless */
    }
    // "logout", not "lost": also forgets this tab's remembered conversation
    // id, so signing in as someone else doesn't try to resume the previous
    // user's conversation.
    await endSession("logout", () => navigate(PATHS.login, { replace: true, state: LEAVE_WITHOUT_ASKING }));
  };

  // New chat: switch to Home, then a fresh conversation_id + cleared transcript
  // via the store (which returns Home to its idle welcome). No full page reload.
  const handleNewChat = () => {
    closeDrawer();
    navigate(PATHS.home);
    void chatStore.reset(chatProfileName(chatType));
  };

  return (
    <div className="flex h-dvh flex-col bg-base-100 text-base-content">
      <div className="flex flex-1 overflow-hidden">
        <LeftPanel
          docked={docked}
          isOpen={docked ? sidebarOpen : drawer === "nav"}
          onToggle={docked ? () => setSidebarOpen(!sidebarOpen) : () => toggleDrawer("nav")}
          navPaths={NAV_PATHS}
          onNavSelect={() => {
            setNavCount((n) => n + 1);
            closeDrawer();
          }}
          onNewChat={handleNewChat}
        >
          <ChatHistory
            onNewChat={handleNewChat}
            onOpenConversation={() => {
              closeDrawer();
              navigate(PATHS.home);
            }}
          />
        </LeftPanel>

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <Header
            title={navId ? navLabel(navId) : "Page not found"}
            onLogout={handleLogout}
            onToggleSettings={() => setRightOpen((v) => !v)}
            nav={
              docked
                ? undefined
                : { open: drawer === "nav", controls: NAV_DRAWER_ID, onToggle: () => toggleDrawer("nav") }
            }
            statusPanel={
              docked || !onHome
                ? undefined
                : {
                    open: drawer === "status",
                    controls: STATUS_PANEL_ID,
                    onToggle: () => toggleDrawer("status"),
                  }
            }
          />
          <main className="flex flex-1 overflow-hidden">
            <div className={`flex flex-1 overflow-hidden ${onHome ? "" : "hidden"}`}>
              <PageHome
                statusDocked={docked}
                statusDrawerOpen={drawer === "status"}
                onStatusDrawerClose={closeDrawer}
                onStatusDrawerOpen={() => setDrawer("status")}
                onBrowseWorkflows={() => navigate(PATHS.workflows)}
              />
            </div>
            <Fragment key={navId === "workflows" ? navCount : undefined}>
              <Outlet />
            </Fragment>
          </main>
        </div>

        {/* Closed, the settings drawer is only zero wide, so it's inert: out of
            the Tab order and the accessibility tree (PPLT-688). It stays
            mounted because it holds the confirmed settings. */}
        <aside
          ref={settingsRef}
          aria-label="Settings"
          inert={!rightOpen}
          className={`${rightOpen ? "w-64 border-l bg-base-200 border-base-300" : "w-0"} transition-[width] duration-200 overflow-hidden flex flex-col`}
        >
          <SettingsPanel onClose={() => setRightOpen(false)} />
        </aside>
      </div>
      <ApprovalToasts
        visibleConversationId={navId === "home" ? conversationId : null}
        onOpenConversation={(id) => {
          navigate(PATHS.home);
          if (id !== conversationId) void chatStore.loadConversation(id);
        }}
      />
    </div>
  );
}
