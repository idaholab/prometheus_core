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

/* approval_card_and_toast_behave_as_before: the inline card and the corner toast behave as they
 * did before the approval requests moved into the RTK Query cache. The pending list is seeded
 * through the cache, `approval_resolved` arrives through the stream bridge, and `fetch` is
 * stubbed as the backend: GET /api/interactions?state=pending lists `rows`, and
 * POST /api/interactions/{id} answers with what `answerInteraction` returns. The store is real. */
import type { ReactElement } from "react";
import { Provider } from "react-redux";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createAppStore, type AppStore } from "@/lib/api/store";
import type { StreamHandlers } from "@/lib/api/stream";
import { bridgeStreamToCache } from "@/lib/api/streamCache";
import type { ApprovalResolvedEvent, Interaction } from "@/lib/api/types";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { ApprovalToasts } from "./ApprovalToasts.tsx";
import { approvalsApi } from "./approvalsApi.ts";
import { APPROVAL_EXPIRY_NOTICE_DELAY_MS, formatClock, resultLine } from "./expiry.ts";
import { requestApprovalFocus } from "./focus.ts";
import { resetNotificationPermissionAsk } from "./notifications.ts";
import { useApprovals } from "./useApprovals.ts";

const CREATED = Date.parse("2026-11-17T12:00:00Z");

function record(overrides: Partial<Interaction> = {}): Interaction {
  return {
    id: "ia_1",
    kind: "approval",
    conversation_id: "c-1",
    task_id: "t-1",
    agent: "thermal-agent",
    skill: "run_transient",
    message: "Delete **3 volumes**? See [details](https://evil.example) ![x](https://track.example/p.gif)",
    state: "pending",
    created_at: new Date(CREATED).toISOString(),
    expires_at: new Date(CREATED + 15 * 60_000).toISOString(),
    ...overrides,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const fetchMock = vi.fn<typeof fetch>();
/** The backend's reply to POST /api/interactions/{id} with `{ decision }`. */
const answerInteraction = vi.fn<(id: string, decision: string) => Promise<Response>>();
/** The backend's pending list. */
let rows: Interaction[] = [];

async function backend(input: RequestInfo | URL): Promise<Response> {
  const request = input as Request;
  const url = new URL(request.url);
  if (request.method === "GET" && `${url.pathname}${url.search}` === "/api/interactions?state=pending") {
    return json(rows);
  }
  if (request.method === "POST" && url.pathname.startsWith("/api/interactions/")) {
    const { decision } = (await request.clone().json()) as { decision: string };
    return answerInteraction(decodeURIComponent(url.pathname.slice("/api/interactions/".length)), decision);
  }
  throw new Error(`unexpected request ${request.method} ${url.pathname}${url.search}`);
}

let store: AppStore;
let subscriber: StreamHandlers | null = null;
let unbridge: () => void = () => {};

/* The cache holds a seeded or resolved row as soon as `seed` or `resolve` returns. The hooks of a
 * mounted component hear of it later (the store batches RTK Query's notifications), so a test
 * that seeds or resolves after rendering waits for the DOM it then asserts. */

/** A request the backend lists as pending, put in the cached list. */
async function seed(overrides: Partial<Interaction> = {}) {
  const interaction = record(overrides);
  rows = [...rows.filter((i) => i.id !== interaction.id), interaction];
  await act(async () => {
    await store.dispatch(approvalsApi.util.upsertQueryData("listPendingInteractions", undefined, rows));
  });
}

/** An `approval_resolved` event for ia_1 from the stream. */
function resolve(overrides: Pick<ApprovalResolvedEvent, "state" | "resolved_by">) {
  rows = rows.filter((i) => i.id !== "ia_1");
  act(() => {
    subscriber?.onApprovalResolved?.({ type: "approval_resolved", interaction_id: "ia_1", ...overrides });
  });
}

/** Render `ui` under the store, and let a pending-list load that its mount starts settle. */
async function renderUi(ui: ReactElement) {
  const result = render(ui, { wrapper: ({ children }) => <Provider store={store}>{children}</Provider> });
  await act(async () => {
    await Promise.all(store.dispatch(approvalsApi.util.getRunningQueriesThunk()));
  });
  return result;
}

function Card() {
  const entry = useApprovals().get("ia_1");
  return entry ? <ApprovalCard entry={entry} /> : null;
}

beforeEach(() => {
  rows = [];
  fetchMock.mockImplementation(backend);
  vi.stubGlobal("fetch", fetchMock);
  store = createAppStore();
  unbridge = bridgeStreamToCache(store, {
    subscribe: (handlers: StreamHandlers) => {
      subscriber = handlers;
      return () => {
        subscriber = null;
      };
    },
  });
});

afterEach(() => {
  unbridge();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("approval_card_and_toast_behave_as_before", () => {
  describe("ApprovalCard", () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(CREATED + 60_000);
    });

    test("renders the markdown message safely with Accept and Decline", async () => {
      await seed();
      await renderUi(<Card />);
      expect(screen.getByText("3 volumes").tagName).toBe("STRONG");
      expect(screen.getByText(/thermal-agent · run_transient asks for your approval/)).toBeTruthy();
      // Link target is shown; the remote image is not loaded.
      expect(screen.getByText(/\(https:\/\/evil\.example\)/)).toBeTruthy();
      expect(screen.queryByRole("img")).toBeNull();
      expect(screen.getByRole("button", { name: "Accept" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
    });

    test("shows the expiry notice only from 5 minutes after creation", async () => {
      await seed();
      await renderUi(<Card />);
      expect(screen.queryByText(/will expire and auto-decline/)).toBeNull();
      act(() => {
        vi.setSystemTime(CREATED + APPROVAL_EXPIRY_NOTICE_DELAY_MS + 1);
        vi.advanceTimersByTime(APPROVAL_EXPIRY_NOTICE_DELAY_MS);
      });
      expect(screen.getByText(/will expire and auto-decline at/)).toBeTruthy();
    });

    test("a short timeout shows the notice from the start", async () => {
      await seed({ expires_at: new Date(CREATED + 2 * 60_000).toISOString() });
      await renderUi(<Card />);
      expect(screen.getByText(/will expire and auto-decline at/)).toBeTruthy();
    });

    test("Accept posts and collapses to the result line", async () => {
      await seed();
      let release: (r: Response) => void = () => {};
      answerInteraction.mockReturnValue(new Promise((r) => (release = r)));
      await renderUi(<Card />);

      await userEvent.click(screen.getByRole("button", { name: "Accept" }));
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(true);
        expect(screen.getByRole("button", { name: "Decline" }).hasAttribute("disabled")).toBe(true);
      });

      await act(async () =>
        release(json(record({ state: "accepted", resolved_by: "user", resolved_at: record().created_at }))),
      );
      expect(answerInteraction).toHaveBeenCalledWith("ia_1", "accept");
      expect(await screen.findByText(/^Accepted by you at/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    });

    test("a 409 answer collapses to the result line of the record resolved elsewhere", async () => {
      await seed();
      const declinedElsewhere = record({
        state: "declined",
        resolved_by: "user",
        resolved_at: new Date(CREATED + 30_000).toISOString(),
      });
      answerInteraction.mockResolvedValue(json(declinedElsewhere, 409));
      await renderUi(<Card />);

      await userEvent.click(screen.getByRole("button", { name: "Accept" }));
      expect(await screen.findByText(/^Declined by you at/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    });

    test.each([
      [{ state: "expired", resolved_by: "timeout" }, /^Expired: auto-declined at/],
      [{ state: "cancelled", resolved_by: "agent" }, /the agent stopped waiting/],
      [{ state: "cancelled", resolved_by: "system" }, /no longer pending/],
    ] as const)("resolved %o shows its result line", async (overrides, text) => {
      await seed();
      resolve(overrides);
      await renderUi(<Card />);
      expect(screen.getByText(text)).toBeTruthy();
    });

    test("Decline posts; a failed answer shows its error; no skill names only the agent", async () => {
      await seed({ skill: "" });
      answerInteraction.mockResolvedValue(json({ detail: "network down" }, 500));
      await renderUi(<Card />);
      expect(screen.getByText(/^thermal-agent asks for your approval/)).toBeTruthy();

      await userEvent.click(screen.getByRole("button", { name: "Decline" }));
      expect(await screen.findByText("network down")).toBeTruthy();
      expect(answerInteraction).toHaveBeenCalledWith("ia_1", "decline");
    });

    test.each([
      ["no detail", {}, "Request failed (500)"],
      ["an empty detail", { detail: "" }, "Could not send your answer."],
    ])("a failed answer with %s shows the generic message", async (_name, body, text) => {
      await seed();
      answerInteraction.mockResolvedValue(json(body, 500));
      await renderUi(<Card />);
      await userEvent.click(screen.getByRole("button", { name: "Accept" }));
      expect(await screen.findByText(text)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false);
    });

    test("an image without alt text and a bare link are shown plainly", async () => {
      await seed({ message: "![](https://track.example/p.gif) https://example.org" });
      await renderUi(<Card />);
      expect(screen.getByText("[image]")).toBeTruthy();
      expect(screen.getByRole("link", { name: "https://example.org" })).toBeTruthy();
      expect(screen.queryByText(/\(https:\/\/example\.org\)/)).toBeNull();
    });
  });

  describe("expiry", () => {
    test("formatClock is empty without a time; a pending request has no result line", () => {
      expect(formatClock(null)).toBe("");
      expect(formatClock(undefined)).toBe("");
      expect(resultLine(record({ state: "pending" }))).toBe("");
    });

    test("an expiry without resolved_at uses expires_at", () => {
      const line = resultLine(record({ state: "expired", resolved_at: null }));
      expect(line).toBe(`Expired: auto-declined at ${formatClock(record().expires_at)}`);
    });

    test("a decline names the user", () => {
      const at = "2026-11-17T12:05:00Z";
      expect(resultLine(record({ state: "declined", resolved_at: at }))).toBe(
        `Declined by you at ${formatClock(at)}`,
      );
    });
  });

  describe("ApprovalCard focus", () => {
    test("an answer given on the card moves focus to the result line, which is a status", async () => {
      await seed();
      answerInteraction.mockResolvedValue(json(record({ state: "accepted", resolved_by: "user" })));
      await renderUi(<Card />);
      await userEvent.click(screen.getByRole("button", { name: "Accept" }));
      const status = await screen.findByRole("status");
      expect(status).toHaveTextContent(/^Accepted by you at/);
      expect(document.activeElement).toBe(status);
    });

    test("a resolution from elsewhere doesn't take focus", async () => {
      await seed();
      await renderUi(<Card />);
      resolve({ state: "expired", resolved_by: "timeout" });
      const status = await screen.findByRole("status");
      expect(document.activeElement).not.toBe(status);
    });

    test("the result line doesn't take focus the user moved elsewhere meanwhile", async () => {
      await seed();
      let release: (r: Response) => void = () => {};
      answerInteraction.mockReturnValue(new Promise((r) => (release = r)));
      await renderUi(
        <>
          <Card />
          <button>elsewhere</button>
        </>,
      );
      await userEvent.click(screen.getByRole("button", { name: "Accept" }));
      screen.getByRole("button", { name: "elsewhere" }).focus();
      await act(async () => release(json(record({ state: "accepted", resolved_by: "user" }))));
      await screen.findByRole("status");
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "elsewhere" }));
    });

    test("Open conversation focuses the card once it is on screen", async () => {
      await seed();
      requestApprovalFocus("ia_1");
      await renderUi(<Card />);
      expect(document.activeElement).toBe(screen.getByRole("group", { name: "Approval request" }));
    });

    test("a card that can't take focus yet (Home hidden) keeps the request until it can", async () => {
      await seed();
      requestApprovalFocus("ia_1");
      const focus = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(() => {});
      const { rerender } = await renderUi(<Card />);
      expect(document.activeElement).toBe(document.body);
      focus.mockRestore();
      rerender(<Card />); // the navigation to Home re-renders it
      expect(document.activeElement).toBe(screen.getByRole("group", { name: "Approval request" }));
    });
  });

  describe("ApprovalToasts", () => {
    test("shows only requests whose conversation isn't on screen", async () => {
      await seed();
      await seed({ id: "ia_2", conversation_id: "c-2", agent: "data-agent" });
      const onOpen = vi.fn();
      await renderUi(<ApprovalToasts visibleConversationId="c-1" onOpenConversation={onOpen} />);
      expect(screen.queryByText(/thermal-agent asks/)).toBeNull();
      expect(screen.getByText(/data-agent asks for your approval/)).toBeTruthy();
    });

    test("Open conversation navigates; the toast leaves once resolved", async () => {
      await seed({ conversation_id: "c-2" });
      const onOpen = vi.fn();
      await renderUi(<ApprovalToasts visibleConversationId={null} onOpenConversation={onOpen} />);
      await userEvent.click(screen.getByRole("button", { name: "Open conversation" }));
      expect(onOpen).toHaveBeenCalledWith("c-2");

      resolve({ state: "declined", resolved_by: "user" });
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    });

    test("the summary drops only Markdown syntax and keeps names and operators", async () => {
      await seed({ conversation_id: "c-2", message: "## Delete `my_data.csv` from run_transient if x > 5?" });
      await renderUi(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
      expect(screen.getByText("Delete my_data.csv from run_transient if x > 5?")).toBeTruthy();
    });

    test("a failed answer shows its error on the toast", async () => {
      await seed({ conversation_id: "c-2" });
      answerInteraction.mockResolvedValue(json({ detail: "network down" }, 500));
      await renderUi(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
      await userEvent.click(screen.getByRole("button", { name: "Accept" }));
      expect(await screen.findByText("network down")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false);
    });

    test("after an answer removes a toast, focus moves to the next one", async () => {
      await seed({ conversation_id: "c-2" });
      await seed({ id: "ia_2", conversation_id: "c-3", agent: "data-agent" });
      answerInteraction.mockResolvedValue(json(record({ state: "accepted", resolved_by: "user" })));
      await renderUi(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
      const [first] = screen.getAllByRole("alert");
      await userEvent.click(within(first).getByRole("button", { name: "Accept" }));
      await waitFor(() => {
        const [next] = screen.getAllByRole("alert");
        expect(next).toHaveTextContent("data-agent asks for your approval");
        expect(next.contains(document.activeElement)).toBe(true);
      });
    });

    test("focus the user moved away from the toasts stays there after an answer", async () => {
      await seed({ conversation_id: "c-2" });
      await seed({ id: "ia_2", conversation_id: "c-3" });
      let release: (r: Response) => void = () => {};
      answerInteraction.mockReturnValue(new Promise((r) => (release = r)));
      await renderUi(
        <>
          <ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />
          <button>elsewhere</button>
        </>,
      );
      await userEvent.click(within(screen.getAllByRole("alert")[0]).getByRole("button", { name: "Accept" }));
      screen.getByRole("button", { name: "elsewhere" }).focus();
      await act(async () => release(json(record({ state: "accepted", resolved_by: "user" }))));
      await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "elsewhere" }));
    });

    test.each(["Accept", "Decline"] as const)("%s on a toast answers the request", async (label) => {
      await seed({ conversation_id: "c-2", message: "\n\n> **Delete** `3` volumes?" });
      answerInteraction.mockReturnValue(new Promise(() => {}));
      await renderUi(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
      expect(screen.getByText("Delete 3 volumes?")).toBeTruthy();

      await userEvent.click(screen.getByRole("button", { name: label }));
      await waitFor(() => expect(answerInteraction).toHaveBeenCalledWith("ia_1", label.toLowerCase()));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(true),
      );
    });
  });

  test("a toast for an empty message shows no summary line", async () => {
    await seed({ conversation_id: "c-2", message: "   \n" });
    await renderUi(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      /thermal-agent asks for your approval\s*Auto-declines/,
    );
  });

  describe("browser notifications", () => {
    class FakeNotification {
      static permission: NotificationPermission = "default";
      static requestPermission = vi.fn(async () => FakeNotification.permission);
      static made: FakeNotification[] = [];
      onclick: (() => void) | null = null;
      close = vi.fn();
      constructor(
        readonly title: string,
        readonly options: NotificationOptions,
      ) {
        FakeNotification.made.push(this);
      }
    }

    function setHidden(hidden: boolean) {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => (hidden ? "hidden" : "visible"),
      });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
    }

    beforeEach(() => {
      resetNotificationPermissionAsk();
      FakeNotification.requestPermission.mockImplementation(async () => FakeNotification.permission);
      FakeNotification.permission = "default";
      FakeNotification.made = [];
      vi.stubGlobal("Notification", FakeNotification);
    });

    afterEach(() => {
      setHidden(false);
      vi.unstubAllGlobals();
    });

    test("asks for permission on the first answer (a user gesture), not when a request arrives", async () => {
      answerInteraction.mockReturnValue(new Promise(() => {}));
      await renderUi(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
      await seed({ conversation_id: "c-2" });
      await seed({ id: "ia_2", conversation_id: "c-2" });
      await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
      expect(FakeNotification.requestPermission).not.toHaveBeenCalled();

      const [first, second] = screen.getAllByRole("alert");
      await userEvent.click(within(first).getByRole("button", { name: "Decline" }));
      await userEvent.click(within(second).getByRole("button", { name: "Accept" }));
      expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
    });

    test("a card's answer asks too, and a rejected prompt is swallowed", async () => {
      FakeNotification.requestPermission.mockRejectedValue(new Error("blocked"));
      answerInteraction.mockReturnValue(new Promise(() => {}));
      await seed();
      await renderUi(<Card />);
      await userEvent.click(screen.getByRole("button", { name: "Accept" }));
      expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
    });

    test("a click uses the latest onOpenConversation; unmounting closes what is shown", async () => {
      FakeNotification.permission = "granted";
      vi.spyOn(window, "focus").mockImplementation(() => {});
      const before = vi.fn();
      const after = vi.fn();
      setHidden(true);
      await seed({ conversation_id: "c-2" });
      const { rerender, unmount } = await renderUi(
        <ApprovalToasts visibleConversationId={null} onOpenConversation={before} />,
      );
      rerender(<ApprovalToasts visibleConversationId={null} onOpenConversation={after} />);
      const [n] = FakeNotification.made;
      act(() => n.onclick?.());
      expect(before).not.toHaveBeenCalled();
      expect(after).toHaveBeenCalledWith("c-2");

      await seed({ id: "ia_2", conversation_id: "c-3" });
      await waitFor(() => expect(FakeNotification.made).toHaveLength(2));
      const second = FakeNotification.made[1];
      unmount();
      expect(second.close).toHaveBeenCalledTimes(1);
    });

    test("while hidden, notifies once per request; a click opens it; resolving closes it", async () => {
      FakeNotification.permission = "granted";
      const focus = vi.spyOn(window, "focus").mockImplementation(() => {});
      const onOpen = vi.fn();
      await seed();
      await renderUi(<ApprovalToasts visibleConversationId="c-1" onOpenConversation={onOpen} />);
      expect(FakeNotification.made).toHaveLength(0);

      setHidden(true);
      await seed({ id: "ia_2", conversation_id: "c-2" });
      await waitFor(() => expect(FakeNotification.made.map((n) => n.options.tag)).toEqual(["ia_1", "ia_2"]));
      expect(FakeNotification.made[0].title).toBe("thermal-agent asks for your approval");

      const [first] = FakeNotification.made;
      act(() => first.onclick?.());
      expect(focus).toHaveBeenCalled();
      expect(onOpen).toHaveBeenCalledWith("c-1");
      expect(first.close).toHaveBeenCalledTimes(1);

      resolve({ state: "accepted", resolved_by: "user" });
      await waitFor(() => expect(first.close).toHaveBeenCalledTimes(2));
      expect(FakeNotification.made).toHaveLength(2);
    });

    test("denied permission shows nothing, and answering doesn't ask again", async () => {
      FakeNotification.permission = "denied";
      answerInteraction.mockReturnValue(new Promise(() => {}));
      await renderUi(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
      setHidden(true);
      await seed({ conversation_id: "c-2" });
      await screen.findByRole("alert");
      expect(FakeNotification.made).toHaveLength(0);
      setHidden(false);
      await userEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Decline" }));
      expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
    });

    test("without the Notification API there are only toasts, and answering asks nothing", async () => {
      vi.stubGlobal("Notification", undefined);
      delete (window as { Notification?: unknown }).Notification;
      answerInteraction.mockReturnValue(new Promise(() => {}));
      await seed({ conversation_id: "c-2" });
      await renderUi(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
      await userEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Accept" }));
      await waitFor(() => expect(answerInteraction).toHaveBeenCalledWith("ia_1", "accept"));
      expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
    });
  });
});
