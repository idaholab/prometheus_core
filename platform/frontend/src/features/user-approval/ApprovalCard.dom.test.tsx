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

import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Interaction } from "@/lib/api/types";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { ApprovalToasts } from "./ApprovalToasts.tsx";
import { APPROVAL_EXPIRY_NOTICE_DELAY_MS, formatClock, resultLine } from "./expiry.ts";
import { requestApprovalFocus } from "./focus.ts";
import { resetNotificationPermissionAsk } from "./notifications.ts";
import { approvalStore } from "./store.ts";

const api = vi.hoisted(() => ({ answerInteraction: vi.fn(), listPendingInteractions: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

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

function seed(overrides: Partial<Interaction> = {}) {
  act(() => approvalStore.onRequested({ type: "approval_requested", interaction: record(overrides) }));
}

function Card() {
  const entry = approvalStore.get("ia_1");
  return entry ? <ApprovalCard entry={entry} /> : null;
}

afterEach(() => {
  act(() => approvalStore.clear());
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("ApprovalCard", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(CREATED + 60_000);
  });

  test("renders the markdown message safely with Accept and Decline", () => {
    seed();
    render(<Card />);
    expect(screen.getByText("3 volumes").tagName).toBe("STRONG");
    expect(screen.getByText(/thermal-agent · run_transient asks for your approval/)).toBeTruthy();
    // Link target is shown; the remote image is not loaded.
    expect(screen.getByText(/\(https:\/\/evil\.example\)/)).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("button", { name: "Accept" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
  });

  test("shows the expiry notice only from 5 minutes after creation", () => {
    seed();
    render(<Card />);
    expect(screen.queryByText(/will expire and auto-decline/)).toBeNull();
    act(() => {
      vi.setSystemTime(CREATED + APPROVAL_EXPIRY_NOTICE_DELAY_MS + 1);
      vi.advanceTimersByTime(APPROVAL_EXPIRY_NOTICE_DELAY_MS);
    });
    expect(screen.getByText(/will expire and auto-decline at/)).toBeTruthy();
  });

  test("a short timeout shows the notice from the start", () => {
    seed({ expires_at: new Date(CREATED + 2 * 60_000).toISOString() });
    render(<Card />);
    expect(screen.getByText(/will expire and auto-decline at/)).toBeTruthy();
  });

  test("Accept posts and collapses to the result line", async () => {
    seed();
    let release: (r: Interaction) => void = () => {};
    api.answerInteraction.mockReturnValue(new Promise((r) => (release = r)));
    const { rerender } = render(<Card />);

    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    rerender(<Card />);
    expect(screen.getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Decline" }).hasAttribute("disabled")).toBe(true);

    await act(async () =>
      release(record({ state: "accepted", resolved_by: "user", resolved_at: record().created_at })),
    );
    rerender(<Card />);
    expect(api.answerInteraction).toHaveBeenCalledWith("ia_1", "accept");
    expect(screen.getByText(/^Accepted by you at/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  });

  test.each([
    [{ state: "expired", resolved_by: "timeout" }, /^Expired: auto-declined at/],
    [{ state: "cancelled", resolved_by: "agent" }, /the agent stopped waiting/],
    [{ state: "cancelled", resolved_by: "system" }, /no longer pending/],
  ] as const)("resolved %o shows its result line", (overrides, text) => {
    seed();
    act(() => approvalStore.onResolved({ type: "approval_resolved", interaction_id: "ia_1", ...overrides }));
    render(<Card />);
    expect(screen.getByText(text)).toBeTruthy();
  });

  test("Decline posts; a failed answer shows its error; no skill names only the agent", async () => {
    seed({ skill: "" });
    api.answerInteraction.mockRejectedValue(new Error("network down"));
    const { rerender } = render(<Card />);
    expect(screen.getByText(/^thermal-agent asks for your approval/)).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Decline" }));
    rerender(<Card />);
    expect(api.answerInteraction).toHaveBeenCalledWith("ia_1", "decline");
    expect(screen.getByText("network down")).toBeTruthy();
  });

  test("an image without alt text and a bare link are shown plainly", () => {
    seed({ message: "![](https://track.example/p.gif) https://example.org" });
    render(<Card />);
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
    seed();
    api.answerInteraction.mockResolvedValue(record({ state: "accepted", resolved_by: "user" }));
    const { rerender } = render(<Card />);
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    rerender(<Card />);
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(/^Accepted by you at/);
    expect(document.activeElement).toBe(status);
  });

  test("a resolution from elsewhere doesn't take focus", () => {
    seed();
    const { rerender } = render(<Card />);
    act(() =>
      approvalStore.onResolved({
        type: "approval_resolved",
        interaction_id: "ia_1",
        state: "expired",
        resolved_by: "timeout",
      }),
    );
    rerender(<Card />);
    expect(document.activeElement).not.toBe(screen.getByRole("status"));
  });

  test("the result line doesn't take focus the user moved elsewhere meanwhile", async () => {
    seed();
    let release: (r: Interaction) => void = () => {};
    api.answerInteraction.mockReturnValue(new Promise((r) => (release = r)));
    const { rerender } = render(
      <>
        <Card />
        <button>elsewhere</button>
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    screen.getByRole("button", { name: "elsewhere" }).focus();
    await act(async () => release(record({ state: "accepted", resolved_by: "user" })));
    rerender(
      <>
        <Card />
        <button>elsewhere</button>
      </>,
    );
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "elsewhere" }));
  });

  test("Open conversation focuses the card once it is on screen", () => {
    seed();
    requestApprovalFocus("ia_1");
    render(<Card />);
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Approval request" }));
  });

  test("a card that can't take focus yet (Home hidden) keeps the request until it can", () => {
    seed();
    requestApprovalFocus("ia_1");
    const focus = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(() => {});
    const { rerender } = render(<Card />);
    expect(document.activeElement).toBe(document.body);
    focus.mockRestore();
    rerender(<Card />); // the navigation to Home re-renders it
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Approval request" }));
  });
});

describe("ApprovalToasts", () => {
  test("shows only requests whose conversation isn't on screen", () => {
    seed();
    act(() =>
      approvalStore.onRequested({
        type: "approval_requested",
        interaction: record({ id: "ia_2", conversation_id: "c-2", agent: "data-agent" }),
      }),
    );
    const onOpen = vi.fn();
    render(<ApprovalToasts visibleConversationId="c-1" onOpenConversation={onOpen} />);
    expect(screen.queryByText(/thermal-agent asks/)).toBeNull();
    expect(screen.getByText(/data-agent asks for your approval/)).toBeTruthy();
  });

  test("Open conversation navigates; the toast leaves once resolved", async () => {
    seed({ conversation_id: "c-2" });
    const onOpen = vi.fn();
    render(<ApprovalToasts visibleConversationId={null} onOpenConversation={onOpen} />);
    await userEvent.click(screen.getByRole("button", { name: "Open conversation" }));
    expect(onOpen).toHaveBeenCalledWith("c-2");

    act(() =>
      approvalStore.onResolved({
        type: "approval_resolved",
        interaction_id: "ia_1",
        state: "declined",
        resolved_by: "user",
      }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("the summary drops only Markdown syntax and keeps names and operators", () => {
    seed({ conversation_id: "c-2", message: "## Delete `my_data.csv` from run_transient if x > 5?" });
    render(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
    expect(screen.getByText("Delete my_data.csv from run_transient if x > 5?")).toBeTruthy();
  });

  test("a failed answer shows its error on the toast", async () => {
    seed({ conversation_id: "c-2" });
    api.answerInteraction.mockRejectedValue(new Error("network down"));
    render(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(await screen.findByText("network down")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(false);
  });

  test("after an answer removes a toast, focus moves to the next one", async () => {
    seed({ conversation_id: "c-2" });
    seed({ id: "ia_2", conversation_id: "c-3", agent: "data-agent" });
    api.answerInteraction.mockResolvedValue(record({ state: "accepted", resolved_by: "user" }));
    render(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
    const [first] = screen.getAllByRole("alert");
    await userEvent.click(within(first).getByRole("button", { name: "Accept" }));
    const [next] = screen.getAllByRole("alert");
    expect(next).toHaveTextContent("data-agent asks for your approval");
    expect(next.contains(document.activeElement)).toBe(true);
  });

  test("focus the user moved away from the toasts stays there after an answer", async () => {
    seed({ conversation_id: "c-2" });
    seed({ id: "ia_2", conversation_id: "c-3" });
    let release: (r: Interaction) => void = () => {};
    api.answerInteraction.mockReturnValue(new Promise((r) => (release = r)));
    render(
      <>
        <ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />
        <button>elsewhere</button>
      </>,
    );
    await userEvent.click(within(screen.getAllByRole("alert")[0]).getByRole("button", { name: "Accept" }));
    screen.getByRole("button", { name: "elsewhere" }).focus();
    await act(async () => release(record({ state: "accepted", resolved_by: "user" })));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "elsewhere" }));
  });

  test.each(["Accept", "Decline"] as const)("%s on a toast answers the request", async (label) => {
    seed({ conversation_id: "c-2", message: "\n\n> **Delete** `3` volumes?" });
    api.answerInteraction.mockReturnValue(new Promise(() => {}));
    render(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
    expect(screen.getByText("Delete 3 volumes?")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: label }));
    expect(api.answerInteraction).toHaveBeenCalledWith("ia_1", label.toLowerCase());
    expect(screen.getByRole("button", { name: "Accept" }).hasAttribute("disabled")).toBe(true);
  });
});

test("a toast for an empty message shows no summary line", () => {
  seed({ conversation_id: "c-2", message: "   \n" });
  render(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
  expect(screen.getByRole("alert")).toHaveTextContent(/thermal-agent asks for your approval\s*Auto-declines/);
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
    api.answerInteraction.mockReturnValue(new Promise(() => {}));
    render(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
    seed({ conversation_id: "c-2" });
    seed({ id: "ia_2", conversation_id: "c-2" });
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();

    const [first, second] = screen.getAllByRole("alert");
    await userEvent.click(within(first).getByRole("button", { name: "Decline" }));
    await userEvent.click(within(second).getByRole("button", { name: "Accept" }));
    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
  });

  test("a card's answer asks too, and a rejected prompt is swallowed", async () => {
    FakeNotification.requestPermission.mockRejectedValue(new Error("blocked"));
    api.answerInteraction.mockReturnValue(new Promise(() => {}));
    seed();
    render(<Card />);
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
  });

  test("a click uses the latest onOpenConversation; unmounting closes what is shown", () => {
    FakeNotification.permission = "granted";
    vi.spyOn(window, "focus").mockImplementation(() => {});
    const before = vi.fn();
    const after = vi.fn();
    setHidden(true);
    seed({ conversation_id: "c-2" });
    const { rerender, unmount } = render(
      <ApprovalToasts visibleConversationId={null} onOpenConversation={before} />,
    );
    rerender(<ApprovalToasts visibleConversationId={null} onOpenConversation={after} />);
    const [n] = FakeNotification.made;
    act(() => n.onclick?.());
    expect(before).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledWith("c-2");

    seed({ id: "ia_2", conversation_id: "c-3" });
    const second = FakeNotification.made[1];
    unmount();
    expect(second.close).toHaveBeenCalledTimes(1);
  });

  test("while hidden, notifies once per request; a click opens it; resolving closes it", () => {
    FakeNotification.permission = "granted";
    const focus = vi.spyOn(window, "focus").mockImplementation(() => {});
    const onOpen = vi.fn();
    seed();
    render(<ApprovalToasts visibleConversationId="c-1" onOpenConversation={onOpen} />);
    expect(FakeNotification.made).toHaveLength(0);

    setHidden(true);
    seed({ id: "ia_2", conversation_id: "c-2" });
    expect(FakeNotification.made.map((n) => n.options.tag)).toEqual(["ia_1", "ia_2"]);
    expect(FakeNotification.made[0].title).toBe("thermal-agent asks for your approval");

    const [first] = FakeNotification.made;
    act(() => first.onclick?.());
    expect(focus).toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalledWith("c-1");
    expect(first.close).toHaveBeenCalledTimes(1);

    act(() =>
      approvalStore.onResolved({
        type: "approval_resolved",
        interaction_id: "ia_1",
        state: "accepted",
        resolved_by: "user",
      }),
    );
    expect(first.close).toHaveBeenCalledTimes(2);
    expect(FakeNotification.made).toHaveLength(2);
  });

  test("denied permission shows nothing, and answering doesn't ask again", async () => {
    FakeNotification.permission = "denied";
    api.answerInteraction.mockReturnValue(new Promise(() => {}));
    render(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
    setHidden(true);
    seed({ conversation_id: "c-2" });
    expect(FakeNotification.made).toHaveLength(0);
    setHidden(false);
    await userEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Decline" }));
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
  });

  test("without the Notification API there are only toasts, and answering asks nothing", async () => {
    vi.stubGlobal("Notification", undefined);
    delete (window as { Notification?: unknown }).Notification;
    api.answerInteraction.mockReturnValue(new Promise(() => {}));
    seed({ conversation_id: "c-2" });
    render(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
    await userEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Accept" }));
    expect(api.answerInteraction).toHaveBeenCalledWith("ia_1", "accept");
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
  });
});
