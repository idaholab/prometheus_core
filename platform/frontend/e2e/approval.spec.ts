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

/* Mid-execution approval (docs/design/user-approval.md) in a real browser, with the
 * backend stubbed: the event stream delivers an approval_requested event, the user
 * answers on the card, and the card collapses to its result line. Accept, Decline,
 * and an expiry (approval_resolved with state=expired) are each covered, as are an
 * answer given in another tab and a request the refetched list no longer has. */
import type { Page } from "@playwright/test";
import type {
  ConfigResponse,
  ConversationHistoryResponse,
  Interaction,
  SessionResponse,
  User,
} from "../src/lib/api/types";
import { expect, test } from "./fixtures";

const CONVERSATION = "conversation-1";

function pending(overrides: Partial<Interaction> = {}): Interaction {
  const now = Date.now();
  return {
    id: "ia_e2e",
    kind: "approval",
    conversation_id: CONVERSATION,
    task_id: "task-1",
    turn_id: null,
    agent: "artifact-debug-agent",
    skill: "request_approval_demo",
    message: "Delete **3 volumes** from the test cluster?",
    state: "pending",
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now + 15 * 60_000).toISOString(),
    ...overrides,
  };
}

function sse(type: string, data: unknown): string {
  return `event: ${type}\ndata: ${JSON.stringify({ type, ...(data as object) })}\n\n`;
}

/** Signed in, on an empty conversation, with `events` as the event stream body.
 * A fulfilled stream ends, and EventSource reconnects and gets the same body
 * again — as the real backend re-sends pending requests on every connect. */
async function signedIn(page: Page, events: () => string, pendingList: () => Interaction[]) {
  const user: User = { identifier: "someone", role: "user", provider: "local" };
  await page.route("/api/auth/me", (route) => route.fulfill({ json: user }));
  await page.route("/api/config", (route) =>
    route.fulfill({
      json: {
        profiles: [],
        chat_intro: "Welcome",
        chat_suggestion_title: "What would you like to do today?",
        workflow_suggestions: [],
        auto_approve_steps: false,
        max_upload_bytes: 10_000_000,
      } satisfies ConfigResponse,
    }),
  );
  await page.route("/api/sessions", (route) =>
    route.fulfill({
      json: {
        conversation_id: CONVERSATION,
        profile: "",
        chat_intro: "Welcome",
        chat_suggestion_title: "What would you like to do today?",
        workflow_suggestions: [],
        auto_approve_steps: false,
      } satisfies SessionResponse,
    }),
  );
  await page.route("/api/conversations/recent*", (route) =>
    route.fulfill({ json: { available: true, conversations: [] } satisfies ConversationHistoryResponse }),
  );
  await page.route("/api/interactions?state=pending", (route) => route.fulfill({ json: pendingList() }));
  await page.route("/api/events", (route) =>
    route.fulfill({ headers: { "content-type": "text/event-stream" }, body: events() }),
  );
  await page.goto("/");
}

for (const [decision, label, result] of [
  ["accept", "Accept", /^Accepted by you at/],
  ["decline", "Decline", /^Declined by you at/],
] as const) {
  test(`${label} on the approval card answers the request`, async ({ page }) => {
    let resolved: Interaction | null = null;
    await page.route("/api/interactions/ia_e2e", (route) => {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toEqual({ decision });
      resolved = pending({
        state: decision === "accept" ? "accepted" : "declined",
        resolved_by: "user",
        resolved_at: new Date().toISOString(),
      });
      return route.fulfill({ json: resolved });
    });
    await signedIn(
      page,
      () => (resolved ? "" : sse("approval_requested", { interaction: pending() })),
      () => (resolved ? [] : [pending()]),
    );

    const card = page.getByRole("group", { name: "Approval request" });
    await expect(card).toBeVisible();
    await expect(card.getByText("3 volumes")).toBeVisible();
    await expect(card.getByText(/artifact-debug-agent · request_approval_demo asks/)).toBeVisible();
    // Answered within 5 minutes: no expiry notice.
    await expect(card.getByText(/will expire/)).toHaveCount(0);

    await card.getByRole("button", { name: label }).click();

    await expect(page.getByText(result)).toBeVisible();
    await expect(page.getByRole("group", { name: "Approval request" })).toHaveCount(0);
  });
}

test("an expired request collapses to its auto-declined line", async ({ page }) => {
  // Created 6 minutes ago with a 7-minute timeout, so the notice shows at once.
  const created = Date.now() - 6 * 60_000;
  const request = pending({
    created_at: new Date(created).toISOString(),
    expires_at: new Date(created + 7 * 60_000).toISOString(),
  });
  let expired = false;
  await signedIn(
    page,
    () =>
      sse("approval_requested", { interaction: request }) +
      (expired
        ? sse("approval_resolved", { interaction_id: request.id, state: "expired", resolved_by: "timeout" })
        : ""),
    () => (expired ? [] : [request]),
  );

  const card = page.getByRole("group", { name: "Approval request" });
  await expect(card.getByText(/This prompt will expire and auto-decline at/)).toBeVisible();

  expired = true; // the next stream reconnect carries the expiry
  await expect(page.getByText(/^Expired: auto-declined at/)).toBeVisible({ timeout: 15_000 });
  await expect(card).toHaveCount(0);
});

test("an answer given in another tab collapses the card here without a click", async ({ page }) => {
  let answered = false;
  await signedIn(
    page,
    () =>
      sse("approval_requested", { interaction: pending() }) +
      (answered
        ? sse("approval_resolved", { interaction_id: "ia_e2e", state: "accepted", resolved_by: "user" })
        : ""),
    () => (answered ? [] : [pending()]),
  );

  const card = page.getByRole("group", { name: "Approval request" });
  await expect(card).toBeVisible();

  answered = true; // the other tab's answer reaches this one on the next stream connect
  await expect(page.getByText(/^Accepted by you at/)).toBeVisible({ timeout: 15_000 });
  await expect(card).toHaveCount(0);
});

test("a card whose request the refetched list no longer has leaves without a result line", async ({
  page,
}) => {
  let gone = false;
  await signedIn(
    page,
    () => (gone ? "" : sse("approval_requested", { interaction: pending() })),
    () => (gone ? [] : [pending()]),
  );

  const card = page.getByRole("group", { name: "Approval request" });
  await expect(card).toBeVisible();

  // Resolved elsewhere while this tab missed its event: the stream stops re-sending it, and
  // the refetch when the stream opens again no longer lists it.
  gone = true;
  await expect(card).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText(/ by you at |auto-declined at/)).toHaveCount(0);
});
