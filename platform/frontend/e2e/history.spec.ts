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

/* Chat History's rename and delete in a real browser, with the backend stubbed.
 * The stubs keep the conversation list on the "server" side, so the refetch
 * after a rename or delete reads back what the request left. Each PATCH and
 * DELETE is held until the test answers it, with success or a 500, so the test
 * sees the row change before the server answers and come back when it fails.
 * A rename keeps its input open and busy until the PATCH answers. */
import type { Locator, Page, Route } from "@playwright/test";
import type { ConversationHistoryResponse, ConversationSummary, User } from "../src/lib/api/types";
import { expect, stubSignedInApp, test, type ErrorBody } from "./fixtures";

const USER: User = { identifier: "someone", role: "user", provider: "local" };

const CREEP = "Alloy 617 creep at 950 C";
const CORROSION = "SS316 corrosion in seawater";
const RENAMED = "Alloy 617 creep, revised";

function row(conversation_id: string, title: string): ConversationSummary {
  return {
    conversation_id,
    title,
    query: `Tell me about ${title}`,
    status: "completed",
    timestamp: new Date().toISOString(),
    pending: false,
  };
}

type Held = { method: string; id: string; body: unknown; route: Route };

/** The backend's conversation list, kept across requests, with every PATCH and
 * DELETE of a conversation held in `held` until the test answers it. While
 * `holdLists` is set, list requests wait in `heldLists` too, until `releaseLists`. */
async function stubConversations(page: Page) {
  const server = {
    rows: [row("conv-creep", CREEP), row("conv-corrosion", CORROSION)],
    listGets: 0,
    listAnswered: 0,
    held: [] as Held[],
    holdLists: false,
    heldLists: [] as Route[],
  };
  async function answerList(route: Route) {
    await route.fulfill({
      json: { available: true, conversations: server.rows } satisfies ConversationHistoryResponse,
    });
    server.listAnswered++;
  }
  await page.route("/api/conversations/recent*", async (route) => {
    server.listGets++;
    if (server.holdLists) server.heldLists.push(route);
    else await answerList(route);
  });
  // PATCH and DELETE of /api/conversations/{id}; the list path above is not an id
  await page.route(
    (url) =>
      /^\/api\/conversations\/[^/]+$/.test(url.pathname) && url.pathname !== "/api/conversations/recent",
    (route) => {
      const request = route.request();
      if (!["PATCH", "DELETE"].includes(request.method())) return route.fallback();
      const id = decodeURIComponent(new URL(request.url()).pathname.split("/").pop()!);
      server.held.push({ method: request.method(), id, body: request.postDataJSON(), route });
    },
  );

  /** Answer a held request as the backend does, storing the change. */
  async function succeed(request: Held) {
    if (request.method === "DELETE") {
      server.rows = server.rows.filter((r) => r.conversation_id !== request.id);
      return request.route.fulfill({ status: 204 });
    }
    const { title } = request.body as { title: string };
    server.rows = server.rows.map((r) => (r.conversation_id === request.id ? { ...r, title } : r));
    const renamed = server.rows.find((r) => r.conversation_id === request.id)!;
    return request.route.fulfill({ json: renamed satisfies ConversationSummary });
  }

  /** Answer a held request with a 500, storing nothing. */
  function fail(request: Held, detail: string) {
    return request.route.fulfill({ status: 500, json: { detail } satisfies ErrorBody });
  }

  /** Every list request so far has been answered, and one more was made after `count`. */
  async function refetchedAfter(count: number) {
    await expect.poll(() => server.listGets).toBeGreaterThan(count);
    await expect.poll(() => server.listAnswered).toBe(server.listGets);
  }

  /** Answer the held list requests, and stop holding new ones. */
  async function releaseLists() {
    server.holdLists = false;
    for (const route of server.heldLists.splice(0)) await answerList(route);
  }

  return { server, succeed, fail, refetchedAfter, releaseLists };
}

/** Signed in on Home with both rows listed and the list settled. */
async function openChatHistory(page: Page, conversations: Awaited<ReturnType<typeof stubConversations>>) {
  await page.route("/api/auth/me", (route) => route.fulfill({ json: USER }));
  // An event stream that stays connecting. The fixture's empty stream ends, and
  // each reconnect refetches the list, which could land while a request is held
  await page.route("/api/events", () => {});
  // The session's POST waits until the rows show, so the list refetch it causes
  // has answered before the test acts
  const sessions: Route[] = [];
  await page.route("/api/sessions", (route) => {
    sessions.push(route);
  });
  await page.goto("/");

  await expect(historyRow(page, CREEP)).toBeVisible();
  await expect(historyRow(page, CORROSION)).toBeVisible();
  await expect.poll(() => sessions.length).toBe(1);
  const before = conversations.server.listGets;
  await sessions[0].fallback();
  await conversations.refetchedAfter(before);
}

function chatHistory(page: Page) {
  return page.getByRole("complementary").filter({ hasText: "Chat History" });
}

function historyRow(page: Page, title: string) {
  return chatHistory(page).getByRole("button", { name: title, exact: true });
}

/** Choose Rename or Delete in a row's options menu, which shows only while the row is hovered. */
async function chooseOption(page: Page, title: string, option: "Rename" | "Delete") {
  await historyRow(page, title).hover();
  await chatHistory(page).getByLabel("Chat options").filter({ visible: true }).click();
  await chatHistory(page).getByRole("button", { name: option }).click();
}

function renameInput(page: Page) {
  return chatHistory(page).getByRole("textbox");
}

/** Rename a row and press Enter. The PATCH is held, so the input stays open:
 * disabled and busy, holding the typed title. */
async function renameTo(page: Page, title: string, next: string) {
  await chooseOption(page, title, "Rename");
  const input = renameInput(page);
  await expect(input).toBeFocused();
  await input.fill(next);
  await input.press("Enter");
  await expect(input).toBeDisabled();
  await expect(input).toHaveAttribute("aria-busy", "true");
  await expect(input).toHaveValue(next);
}

/** The error shows below the row, or the rename input, it belongs to. */
async function expectErrorUnder(page: Page, above: Locator, message: string) {
  const alert = chatHistory(page).getByRole("alert");
  await expect(alert).toHaveText(message);
  const aboveBox = (await above.boundingBox())!;
  const alertBox = (await alert.boundingBox())!;
  expect(alertBox.y).toBeGreaterThanOrEqual(aboveBox.y + aboveBox.height);
}

test.beforeEach(async ({ page }) => {
  await stubSignedInApp(page);
});

test("a rename keeps its input busy until its one PATCH answers, then shows the new title", async ({
  page,
}) => {
  const conversations = await stubConversations(page);
  const { server } = conversations;
  await openChatHistory(page, conversations);

  // The cache already holds the new title, but this row shows its busy input,
  // not its title, until the PATCH answers
  await renameTo(page, CREEP, RENAMED);
  await expect.poll(() => server.held.length).toBe(1);
  await expect(historyRow(page, CREEP)).toHaveCount(0);
  await expect(historyRow(page, CORROSION)).toBeVisible();

  const listed = server.listGets;
  await conversations.succeed(server.held[0]);
  await expect(renameInput(page)).toHaveCount(0);
  await expect(historyRow(page, RENAMED)).toBeVisible();
  await conversations.refetchedAfter(listed);
  await expect(historyRow(page, RENAMED)).toBeVisible();
  await expect(historyRow(page, CREEP)).toHaveCount(0);
  await expect(chatHistory(page).getByRole("alert")).toHaveCount(0);
  expect(
    server.held.map(({ method, id, body }) => ({ method, id, body })),
    "Enter sends exactly one PATCH",
  ).toEqual([{ method: "PATCH", id: "conv-creep", body: { title: RENAMED } }]);
});

test("a rename the server refuses keeps the typed title with the error, and Escape shows the old title", async ({
  page,
}) => {
  const conversations = await stubConversations(page);
  const { server } = conversations;
  await openChatHistory(page, conversations);

  await renameTo(page, CREEP, RENAMED);
  await expect.poll(() => server.held.length).toBe(1);

  // The failed rename refetches the list. That refetch is held, so the old title
  // can only come back from the rollback of the cached list, not from the server
  const listed = server.listGets;
  server.holdLists = true;
  await conversations.fail(server.held[0], "Could not save the title");
  await expect.poll(() => server.listGets).toBe(listed + 1);
  expect(server.listAnswered).toBe(listed);

  // The input stays open with what the user typed, enabled again, the error under it
  const input = renameInput(page);
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue(RENAMED);
  await expect(input).not.toHaveAttribute("aria-busy", "true");
  await expectErrorUnder(page, input, "Could not save the title");

  await input.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(historyRow(page, CREEP)).toBeVisible();
  await expect(historyRow(page, RENAMED)).toHaveCount(0);
  await expect(chatHistory(page).getByRole("alert")).toHaveCount(0);
  expect(server.listAnswered, "the refetch is still held").toBe(listed);

  // Focus moves on; neither Escape, the blur of the closing input, nor moving
  // focus sends another PATCH
  await page.keyboard.press("Tab");
  // The refetch after the failure agrees
  await conversations.releaseLists();
  await conversations.refetchedAfter(listed);
  await expect(historyRow(page, CREEP)).toBeVisible();
  await expect(historyRow(page, RENAMED)).toHaveCount(0);
  expect(
    server.held.map(({ method, id }) => ({ method, id })),
    "exactly one PATCH, none after Escape",
  ).toEqual([{ method: "PATCH", id: "conv-creep" }]);
});

test("a delete removes the row before its DELETE answers, and the refetch keeps it gone", async ({
  page,
}) => {
  const conversations = await stubConversations(page);
  const { server } = conversations;
  await openChatHistory(page, conversations);

  await chooseOption(page, CORROSION, "Delete");

  await expect.poll(() => server.held.length).toBe(1);
  await expect(historyRow(page, CORROSION)).toHaveCount(0);
  await expect(historyRow(page, CREEP)).toBeVisible();

  const listed = server.listGets;
  await conversations.succeed(server.held[0]);
  await conversations.refetchedAfter(listed);
  await expect(historyRow(page, CORROSION)).toHaveCount(0);
  await expect(historyRow(page, CREEP)).toBeVisible();
  await expect(chatHistory(page).getByRole("alert")).toHaveCount(0);
  expect(server.held.map(({ method, id }) => ({ method, id }))).toEqual([
    { method: "DELETE", id: "conv-corrosion" },
  ]);
});

test("a delete the server refuses puts the row back, with the error under it", async ({ page }) => {
  const conversations = await stubConversations(page);
  const { server } = conversations;
  await openChatHistory(page, conversations);

  await chooseOption(page, CORROSION, "Delete");
  await expect.poll(() => server.held.length).toBe(1);
  await expect(historyRow(page, CORROSION)).toHaveCount(0);

  // The failed delete refetches the list. That refetch is held, so the row can
  // only come back from the rollback of the cached list, not from the server
  const listed = server.listGets;
  server.holdLists = true;
  await conversations.fail(server.held[0], "Could not delete the chat");
  await expect.poll(() => server.listGets).toBe(listed + 1);
  expect(server.listAnswered).toBe(listed);

  await expect(historyRow(page, CORROSION)).toBeVisible();
  await expectErrorUnder(page, historyRow(page, CORROSION), "Could not delete the chat");
  expect(server.listAnswered, "the refetch is still held").toBe(listed);
  // The refetch after the failure agrees, and the error stays
  await conversations.releaseLists();
  await conversations.refetchedAfter(listed);
  await expect(historyRow(page, CORROSION)).toBeVisible();
  await expect(historyRow(page, CREEP)).toBeVisible();
  await expectErrorUnder(page, historyRow(page, CORROSION), "Could not delete the chat");
});
