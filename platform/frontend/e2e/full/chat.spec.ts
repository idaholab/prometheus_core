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

/* Feature: chatting with the platform's agent.
 *
 * A signed-in user sends a message from Home and gets the agent's reply in the
 * transcript. On the way, the message crosses every part of the platform: the
 * browser posts it through nginx to the backend, the backend sends it to the
 * client agent over A2A, and the reply comes back over the backend's event
 * stream (SSE). These tests stand in for that feature's behavior spec until the
 * platform has one (TESTING.md, "Rules for every test").
 *
 * In the e2e stack, the stub agent (platform/e2e/stub-client-agent) takes the
 * client agent's place. It gives the same answer to every message and never
 * calls an LLM, so a test knows the reply in advance. What the real agent says
 * is not checked here, and neither is chat history: the real client agent saves
 * each chat itself (client-agent/conversation_store.py), and the stub doesn't,
 * so a chat in this stack is not listed under Chat History after a reload.
 *
 * Known bug: with the real client agent, about one turn in three hangs with
 * the reply sent but the chat never settling, until PR 382 ("Settle a chat
 * turn from its POST reply or turn_done") merges. The stub answers at once and
 * hasn't hit it in 25 runs, but a failure here that shows the reply in the
 * backend log and not on screen is most likely that bug, not this test.
 *
 * Every test starts signed in as the e2e admin (global-setup.ts). */
import { expect, test } from "./fixtures";

// The stub's fixed answer (TEXT_ANSWER in platform/e2e/stub-client-agent/agent.py)
const STUB_ANSWER = "This is the e2e stub agent. It gives this same answer to every message.";

/**
 * Behavior: a message sent from Home gets the agent's reply in the transcript.
 * - Given a signed-in user on Home, with a new chat,
 * - when they type a message and press Enter,
 * - then their message appears in the transcript,
 * - and the agent's reply appears after it,
 * - and the chat settles: the "Assistant is thinking" indicator goes away and
 *   the message box takes input again,
 * - and nothing on the way throws or gets a failed /api request (fixtures.ts).
 */
test("a user sends a message and gets the agent's reply", async ({ page }) => {
  await page.goto("/");
  const main = page.getByRole("main");
  const message = main.getByRole("textbox", { name: "Message" });
  // Unique per run, so a rerun against the same stack can't match an old chat
  const prompt = `Hello from the e2e chat test ${Date.now()}`;

  await message.fill(prompt);
  await message.press("Enter");

  await expect(main.getByText(prompt, { exact: true })).toBeVisible();
  await expect(main.getByText(STUB_ANSWER, { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(main.getByLabel("Assistant is thinking")).toHaveCount(0);
  await expect(message).toBeEditable();
});

/**
 * Behavior: the scroll-to-latest button can be reached with Tab only while it
 * shows.
 * - Given a signed-in user on Home, with a chat long enough to scroll,
 * - when the chat is at its latest message and they press Shift+Tab from the
 *   message box back to the latest turn, past where the button sits,
 * - then focus never lands on "Scroll to latest message", which is out of
 *   sight there,
 * - and when they scroll the chat up, the button shows,
 * - and the same Shift+Tab from the message box then reaches it.
 *
 * Why end-to-end: axe doesn't check whether a hidden control can be focused,
 * and whether the chat scrolls depends on the real layout (PPLT-325 review).
 */
test("Tab skips the scroll-to-latest button at the latest message and reaches it once it shows", async ({
  page,
}) => {
  await page.goto("/");
  const main = page.getByRole("main");
  const message = main.getByRole("textbox", { name: "Message" });
  const scrollToLatest = main.getByRole("button", { name: "Scroll to latest message" });
  // The wrapper that fades the button in and out (Chat.tsx). While it's out the
  // wrapper is inert, which takes the button out of the accessibility tree, so
  // getByRole can't find it then; this finds it by its label instead
  const buttonWrapper = main.locator('div:has(> * > [aria-label="Scroll to latest message"])');

  /** Whether the chat holds more than it shows, so it can scroll: its scroll container
   * is the nearest ancestor of the latest reply that scrolls (Chat.tsx). */
  const chatOverflows = () =>
    main
      .getByText(STUB_ANSWER, { exact: true })
      .last()
      .evaluate((reply) => {
        for (let node = reply.parentElement; node; node = node.parentElement) {
          if (getComputedStyle(node).overflowY === "auto") return node.scrollHeight > node.clientHeight;
        }
        return false;
      });

  // Turns until the chat is taller than its view: three or four at Desktop Chrome's
  // size, as the composer's height decides (52px with nothing attached, Figma B′.2)
  const MAX_TURNS = 6;
  for (let turn = 1; turn === 1 || !(await chatOverflows()); turn++) {
    if (turn > MAX_TURNS) throw new Error(`The chat didn't scroll after ${MAX_TURNS} turns`);
    await message.fill(`Scroll test ${turn} ${Date.now()}`);
    await message.press("Enter");
    await expect(main.getByText(STUB_ANSWER, { exact: true })).toHaveCount(turn, { timeout: 30_000 });
    await expect(main.getByLabel("Assistant is thinking")).toHaveCount(0);
    await expect(message).toBeEditable();
  }

  // The latest turn's last control above the button; the button sits between it and the composer
  const lastTurnControl = main.getByRole("button", { name: "Stub agent is answering." }).last();

  /** Tabs back (Shift+Tab) from the message box to the latest turn's control,
   * the stretch of the page the button is in, and says whether focus landed on
   * the button on the way. Both ends are on screen, so tabbing doesn't scroll
   * the chat. (Tabbing round the whole page would: it reaches the first turn,
   * which scrolls the chat up, and the button then shows, as it should.) */
  async function tabbingReachesButton() {
    await message.focus();
    for (let press = 0; press < 10; press++) {
      await page.keyboard.press("Shift+Tab");
      if (await scrollToLatest.evaluate((button) => button === document.activeElement)) return true;
      if (await lastTurnControl.evaluate((control) => control === document.activeElement)) return false;
    }
    throw new Error("Shift+Tab didn't reach the latest turn from the message box in 10 presses");
  }

  // At the latest message: the button is out of sight and Tab skips it
  await expect(buttonWrapper).toHaveCSS("opacity", "0");
  expect(await tabbingReachesButton(), "Tab reached the hidden scroll-to-latest button").toBe(false);

  // Scrolled up, with the wheel over the chat as a user would: the button shows and Tab reaches it
  await main.getByText(STUB_ANSWER, { exact: true }).last().hover();
  await page.mouse.wheel(0, -600);
  await expect(buttonWrapper).toHaveCSS("opacity", "1");
  expect(await tabbingReachesButton(), "Tab didn't reach the scroll-to-latest button once it showed").toBe(
    true,
  );
});
