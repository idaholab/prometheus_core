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

/* The app shell below lg in a real browser (Figma Small screens, PPLT-299): at
 * 375px (phone) and 768px (tablet) there is no sidebar, the page never scrolls
 * sideways, and the nav and Home's status panel open as drawers over a page
 * that never resizes. */
import type {
  ConfigResponse,
  ConversationDetailResponse,
  ConversationHistoryResponse,
  Interaction,
  SessionResponse,
  User,
  WorkflowListResponse,
} from "../src/lib/api/types";
import { expect, test } from "./fixtures";
import type { Page } from "@playwright/test";

const USER: User = { identifier: "someone", role: "admin", provider: "local" };

/** What a signed-in app loads: config, a chat session, history and the event stream. */
async function stubSignedInApp(page: Page) {
  await page.route("/api/auth/me", (route) => route.fulfill({ json: USER }));
  await page.route("/api/config", (route) =>
    route.fulfill({
      json: {
        profiles: [],
        chat_intro: "Welcome to the Prometheus Platform.",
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
        chat_intro: "Welcome to the Prometheus Platform.",
        chat_suggestion_title: "What would you like to do today?",
        workflow_suggestions: [],
        auto_approve_steps: false,
      } satisfies SessionResponse,
    }),
  );
  await page.route("/api/conversations/recent*", (route) =>
    route.fulfill({
      json: {
        available: true,
        conversations: [
          {
            conversation_id: "conversation-2",
            title: "Thermal Analysis RC-7",
            query: "",
            status: "done",
            timestamp: "",
            pending: false,
          },
        ],
      } satisfies ConversationHistoryResponse,
    }),
  );
  await page.route("/api/conversations/*/resume", (route) =>
    route.fulfill({
      json: {
        conversation_id: "conversation-2",
        title: "Thermal Analysis RC-7",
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
  await page.route("/api/interactions*", (route) => route.fulfill({ json: [] satisfies Interaction[] }));
}

async function openHome(page: Page, width: number, user: User = USER) {
  await page.setViewportSize({ width, height: width < 768 ? 812 : 1024 });
  // With reduced motion a drawer appears at once (Figma P.1), so a size or a
  // screenshot is never taken mid-slide
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stubSignedInApp(page);
  // After stubSignedInApp, so it wins over that admin stub
  await page.route("/api/auth/me", (route) => route.fulfill({ json: user }));
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

const nav = (page: Page) => page.getByRole("dialog", { name: "Navigation" });
const statusPanel = (page: Page) => page.getByRole("dialog", { name: "Status panel" });
const menuButton = (page: Page) => page.getByRole("button", { name: "Open navigation" });
const panelButton = (page: Page) => page.locator('header [aria-controls="home-status-panel"]');
const main = (page: Page) => page.locator("main");

async function noSidewaysScroll(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

/** Saves a screenshot for the PR, next to the test results. */
async function shot(page: Page, name: string) {
  // Off every control, so no hover tooltip shows; focus rings stay
  await page.mouse.move(0, 0);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
    // Finishes the colour transitions the theme switch starts
    await page.screenshot({
      path: test.info().outputPath(`${name}-${colorScheme}.png`),
      animations: "disabled",
    });
  }
}

for (const [device, width] of [
  ["phone", 375],
  ["tablet", 768],
] as const) {
  test.describe(`${device} (${width}px)`, () => {
    test("no sidebar, full-width page, no sideways scroll, and the drawers start closed", async ({
      page,
    }) => {
      await openHome(page, width);
      await expect(page.getByRole("complementary", { name: "Navigation" })).toHaveCount(0);
      await expect(nav(page)).toBeHidden();
      await expect(statusPanel(page)).toBeHidden();
      expect((await main(page).boundingBox())?.width).toBe(width);
      await noSidewaysScroll(page);
      await shot(page, `${device}-home`);
    });

    test("the nav opens over the page without resizing it, and closes on Escape", async ({ page }) => {
      await openHome(page, width);
      const before = await main(page).boundingBox();

      await menuButton(page).click();
      await expect(nav(page)).toBeVisible();
      await expect(menuButton(page)).toHaveAttribute("aria-expanded", "true");
      await expect(nav(page).getByRole("link", { name: "Home" })).toBeFocused();
      await expect(nav(page).getByText("Accelerate Nuclear Deployment")).toBeVisible();
      await expect(nav(page).getByText("Chat History")).toBeVisible();
      await expect(nav(page).getByRole("link", { name: "Admin" })).toBeVisible();
      expect(await main(page).boundingBox()).toEqual(before);
      // A full-screen sheet on a phone; 256px over a backdrop on a tablet
      expect((await nav(page).boundingBox())?.width).toBe(device === "phone" ? width : 256);
      await expect(page.getByTestId("app-nav-backdrop")).toBeVisible({ visible: device === "tablet" });
      await noSidewaysScroll(page);
      await shot(page, `${device}-nav`);

      await page.keyboard.press("Escape");
      await expect(nav(page)).toBeHidden();
      await expect(menuButton(page)).toBeFocused();
    });

    test("choosing a chat in the nav closes it", async ({ page }) => {
      await openHome(page, width);
      await menuButton(page).click();
      await nav(page).getByRole("button", { name: "Thermal Analysis RC-7" }).click();
      await expect(nav(page)).toBeHidden();
    });

    test("the status panel opens from the header and the nav replaces it", async ({ page }) => {
      await openHome(page, width);
      const before = await main(page).boundingBox();

      await panelButton(page).click();
      await expect(statusPanel(page)).toBeVisible();
      await expect(statusPanel(page).getByRole("tab", { name: "Active Jobs" })).toBeVisible();
      expect(await main(page).boundingBox()).toEqual(before);
      expect((await statusPanel(page).boundingBox())?.width).toBe(device === "phone" ? width : 360);
      await noSidewaysScroll(page);
      await shot(page, `${device}-status`);

      await statusPanel(page).getByRole("button", { name: "Close status panel" }).click();
      await expect(statusPanel(page)).toBeHidden();
      await expect(panelButton(page)).toBeFocused();
    });
  });
}

// review-panel TECH-1: for a user (no Admin link) with chat history the nav's
// last control is the closed "Chat options" menu of the last row. Tab and
// Shift+Tab must wrap inside the drawer, never leaving it for the header.
test("at 375px, for a user who isn't an admin, Tab and Shift+Tab stay inside the nav", async ({ page }) => {
  await openHome(page, 375, { ...USER, role: "user" });
  await menuButton(page).click();
  await expect(nav(page).getByRole("button", { name: "Thermal Analysis RC-7" })).toBeVisible();
  await expect(nav(page).getByRole("link", { name: "Admin" })).toHaveCount(0);

  const inNav = () => page.evaluate(() => !!document.activeElement?.closest("#app-nav"));
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press(key);
      expect(await inNav(), `focus left the nav after ${key} ×${i + 1}`).toBe(true);
    }
  }
});

// review-panel USER-1: below lg the panel is a closed drawer, so clicking an
// upload line has to open it, or the file opens out of sight.
test("at 375px clicking an upload line in the chat opens the status panel on it", async ({ page }) => {
  await openHome(page, 375);
  // A later route wins: the chat from history now has one saved upload
  await page.route("/api/conversations/*/resume", (route) =>
    route.fulfill({
      json: {
        conversation_id: "conversation-2",
        title: "Thermal Analysis RC-7",
        profile: "",
        auto_approve_steps: false,
        messages: [
          {
            role: "user",
            content: "Plot this",
            timestamp: "",
            artifact_ids: [],
            uploads: [
              {
                name: "plot.png",
                mime_type: "image/png",
                size_bytes: 147456,
                saved: true,
                artifact_id: "upload-plot",
                artifact: {
                  artifact_id: "upload-plot",
                  name: "plot.png",
                  description: "",
                  tags: [],
                  render_hint: "image",
                },
              },
            ],
          },
        ],
        artifacts: [],
      } satisfies ConversationDetailResponse,
    }),
  );
  // The viewer loads the file itself
  await page.route("/api/artifacts/upload-plot/content", (route) =>
    route.fulfill({ contentType: "image/png", body: Buffer.alloc(0) }),
  );

  await menuButton(page).click();
  await nav(page).getByRole("button", { name: "Thermal Analysis RC-7" }).click();
  await expect(statusPanel(page)).toBeHidden();

  await page.getByRole("button", { name: "Open plot.png" }).click();
  await expect(statusPanel(page)).toBeVisible();
  await expect(statusPanel(page).getByRole("tab", { name: /Artifacts/ })).toHaveClass(/tab-active/);
  await expect(panelButton(page)).toHaveAttribute("aria-expanded", "true");
});

// review-panel CI-2: browser Back leaves Home without a nav click, so only the
// shell's reset closes the status drawer. Without it the drawer stays open
// while hidden off Home, its key listener still running, and is still open
// when the user comes back.
test("at 768px leaving Home with Back closes the status drawer, so it's closed on the way back", async ({
  page,
}) => {
  await page.route("/api/workflows", (route) =>
    route.fulfill({ json: { available: true, workflows: [] } satisfies WorkflowListResponse }),
  );
  await openHome(page, 768);
  // Workflows, then Home again, so Back from Home lands on Workflows
  await menuButton(page).click();
  await nav(page).getByRole("link", { name: "Workflows" }).click();
  await expect(page).toHaveURL("/workflows");
  await menuButton(page).click();
  await nav(page).getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL("/");

  await panelButton(page).click();
  await expect(statusPanel(page)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/workflows");
  await expect(page.getByRole("heading", { level: 1, name: "Workflow Console" })).toBeVisible();
  await expect(statusPanel(page)).toBeHidden();

  // No trap is left holding Tab: it moves through the page and never into a
  // closed drawer, and Shift+Tab gets back to the header's menu button
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(false);
  }
  await menuButton(page).focus();
  await page.keyboard.press("Tab");
  await expect(menuButton(page)).not.toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(menuButton(page)).toBeFocused();

  // Forward to Home again: the drawer was closed on the way out, so it starts closed
  await page.goForward();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await expect(statusPanel(page)).toBeHidden();
  await expect(panelButton(page)).toHaveAttribute("aria-expanded", "false");
});

test("on a tablet a backdrop tap closes the drawer", async ({ page }) => {
  await openHome(page, 768);
  await menuButton(page).click();
  await expect(nav(page)).toBeVisible();
  // Right of the 256px drawer
  await page.mouse.click(600, 500);
  await expect(nav(page)).toBeHidden();
});

const breadcrumb = (page: Page) => page.getByRole("navigation", { name: "Breadcrumb" });

/** Whether an element's text is cut short (it is wider than the space it has). */
const isCut = (el: HTMLElement | SVGElement) => el.scrollWidth > el.clientWidth;

test("at 375px Home shows its whole breadcrumb, with nothing cut", async ({ page }) => {
  await openHome(page, 375);
  await expect(breadcrumb(page)).toHaveText("INL / Prometheus/Home");
  for (const crumb of await breadcrumb(page).getByRole("listitem").all()) {
    await expect(crumb).toBeVisible();
    expect(await crumb.evaluate(isCut)).toBe(false);
  }
});

test("at 375px a long breadcrumb keeps every crumb and truncates the leading ones first", async ({
  page,
}) => {
  await openHome(page, 375);
  await menuButton(page).click();
  await nav(page).getByRole("link", { name: "Approval Queue" }).click();
  const crumbs = breadcrumb(page).getByRole("listitem");
  await expect(breadcrumb(page)).toContainText("Approval Queue");
  const current = breadcrumb(page).locator('[aria-current="page"]');
  await expect(current).toHaveText("Approval Queue");
  await expect(current).toBeVisible();
  // The trail is longer than the space: the leading crumb is cut, not hidden,
  // and the current one still fits
  await expect(crumbs.first()).toBeVisible();
  expect(await crumbs.first().evaluate(isCut)).toBe(true);
  expect(await current.evaluate(isCut)).toBe(false);
  await noSidewaysScroll(page);
});

test("at 375px a long title truncates on one line with the full text in its title", async ({ page }) => {
  await openHome(page, 375);
  await menuButton(page).click();
  await nav(page).getByRole("link", { name: "Approval Queue" }).click();
  const full = "Human-in-the-Loop Checkpoint Console";
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveAttribute("title", full);
  await expect(page).toHaveTitle(`${full} · Prometheus`);
  // Cut short with an ellipsis, on one line, and the bar keeps its 56px height
  expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  expect((await title.boundingBox())!.height).toBeLessThan(30);
  expect((await page.getByRole("banner").boundingBox())?.height).toBe(56);
  await noSidewaysScroll(page);
  await shot(page, "phone-long-title");
});

test("at 1024px the sidebar docks and the drawers are gone", async ({ page }) => {
  await openHome(page, 1024);
  await expect(page.getByRole("complementary", { name: "Navigation" })).toBeVisible();
  await expect(menuButton(page)).toHaveCount(0);
  await expect(panelButton(page)).toHaveCount(0);
  await noSidewaysScroll(page);
  await shot(page, "laptop-home");
});

// review-panel CI-3: in a real browser, not only by class name in jsdom
test("at 1024px a collapsed sidebar stays collapsed after a reload", async ({ page }) => {
  await openHome(page, 1024);
  const sidebar = page.getByRole("complementary", { name: "Navigation" });
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  // The rail animates its width, so wait for it to settle
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(64);

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  // The rail animates its width, so wait for it to settle
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(64);
});

test("at 375px with both drawers closed, Tab never reaches inside them", async ({ page }) => {
  await openHome(page, 375);
  await expect(nav(page)).toBeHidden();
  // More stops than the header and the Home page have, so Tab goes round the page
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Tab");
    const where = await page.evaluate(
      () => document.activeElement?.closest("#app-nav, #home-status-panel")?.id ?? null,
    );
    expect(where, `Tab ×${i + 1} reached inside #${where}`).toBeNull();
  }
});
