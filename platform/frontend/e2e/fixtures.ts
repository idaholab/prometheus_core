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

/* Shared setup for every e2e spec. Import `test` and `expect` from here rather
 * than from @playwright/test, so each test starts as a signed-out visitor with
 * /api stubbed and fails if it makes a call no stub answers. */
import { expect, test as base, type Page } from "@playwright/test";
import type {
  AuthProvider,
  ConfigResponse,
  ConversationDetailResponse,
  ConversationHistoryResponse,
  Interaction,
  SessionResponse,
  SetupStatus,
} from "../src/lib/api/types";

/* Stub bodies are typed with the app's own API types, so a change to a
 * response shape fails `npm run typecheck` until the stubs match it. */
export type ErrorBody = { detail: string };

export const test = base.extend({
  page: async ({ page }, provide) => {
    // The /api calls no stub answered. The app shrugs off a 404 in several
    // places, so without this a missing stub would go unnoticed
    const unstubbed: string[] = [];

    // A signed-out visitor on a set-up install: setup is done, there's no
    // session and no OIDC provider. Anything else under /api is a 404, and is
    // recorded so the test fails. A test adds or overrides stubs with its own
    // page.route; the most recently added route wins
    await page.route("/api/**", (route) => {
      const request = route.request();
      unstubbed.push(`${request.method()} ${new URL(request.url()).pathname}`);
      return route.fulfill({ status: 404, json: { detail: "Not stubbed" } satisfies ErrorBody });
    });
    await page.route("/api/setup/status", (route) =>
      route.fulfill({ json: { needs_setup: false } satisfies SetupStatus }),
    );
    await page.route("/api/auth/me", (route) =>
      route.fulfill({ status: 401, json: { detail: "Not authenticated" } satisfies ErrorBody }),
    );
    await page.route("/api/auth/providers", (route) => route.fulfill({ json: [] satisfies AuthProvider[] }));

    await provide(page);

    expect(unstubbed, "/api calls with no stub; add a page.route for each").toEqual([]);
  },
});

export { expect };

/** What a signed-in app loads: config, a chat session, history and the event stream. */
export async function stubSignedInApp(page: Page) {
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
        conversation_id: "conversation-1",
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
  // After a reload, chat resumes the conversation this tab remembers
  await page.route("/api/conversations/*/resume", (route) =>
    route.fulfill({
      json: {
        conversation_id: "conversation-1",
        title: "",
        profile: "",
        auto_approve_steps: false,
        messages: [],
        artifacts: [],
      } satisfies ConversationDetailResponse,
    }),
  );
  await page.route("/api/events", (route) =>
    route.fulfill({ headers: { "content-type": "text/event-stream" }, body: "" }),
  );
  // No approval requests waiting
  await page.route("/api/interactions*", (route) => route.fulfill({ json: [] satisfies Interaction[] }));
}
