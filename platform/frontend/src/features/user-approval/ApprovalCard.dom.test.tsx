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

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Interaction } from "@/lib/api/types";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { ApprovalToasts } from "./ApprovalToasts.tsx";
import { APPROVAL_EXPIRY_NOTICE_DELAY_MS, formatClock, resultLine } from "./expiry.ts";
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
    expect(document.querySelector("img")).toBeNull();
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
  test("formatClock is empty without a time; an unknown state has no result line", () => {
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
    FakeNotification.permission = "default";
    FakeNotification.made = [];
    vi.stubGlobal("Notification", FakeNotification);
  });

  afterEach(() => {
    setHidden(false);
    vi.unstubAllGlobals();
  });

  test("asks for permission once, when a request arrives while the tab is visible", () => {
    render(<ApprovalToasts visibleConversationId="c-1" onOpenConversation={vi.fn()} />);
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
    seed();
    seed({ id: "ia_2" });
    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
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

  test("denied permission shows nothing", () => {
    FakeNotification.permission = "denied";
    render(<ApprovalToasts visibleConversationId="c-1" onOpenConversation={vi.fn()} />);
    setHidden(true);
    seed();
    expect(FakeNotification.made).toHaveLength(0);
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
  });

  test("without the Notification API there are only toasts", () => {
    vi.stubGlobal("Notification", undefined);
    delete (window as { Notification?: unknown }).Notification;
    seed({ conversation_id: "c-2" });
    render(<ApprovalToasts visibleConversationId={null} onOpenConversation={vi.fn()} />);
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});
