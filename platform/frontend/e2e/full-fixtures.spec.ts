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

/* The full-stack page fixture (full/fixtures.ts) waits before page.goto() and
 * page.reload() until no /api request is in flight and /api has been quiet for
 * 100 ms. This runs the real fixture without the
 * stack: page.route serves two tiny pages and a slow /api answer, and the app
 * is never loaded. Without the wait, the navigation aborts the /api request,
 * and the fixture fails the test with ERR_ABORTED. It imports the full-stack
 * fixture on purpose, because that fixture is what it tests, and it stays in
 * e2e/ so that it runs in the stubbed job with no stack. */
import type { Page } from "@playwright/test";
import { expect, test } from "./full/fixtures";

/** A page whose script starts a POST to /api. */
const PROBE_PAGE = `<h1>first</h1><script>fetch("/api/settle-probe", { method: "POST" })</script>`;

/* The gap before the second POST is longer than the fixture's 20 ms poll, so the
 * fixture sees nothing pending, and shorter than its 100 ms quiet period. */
const CHAINED_GAP_MS = 50;

/** A page whose script starts a second POST to /api 50 ms after the first one answers.
 * It reads the first body, as an app does. Unread, the first call stays pending
 * in Playwright until the second one starts, and the gap is never seen. */
const CHAINED_PAGE = `<h1>first</h1><script>
  fetch("/api/settle-probe", { method: "POST" })
    .then((response) => response.text())
    .then(() => new Promise((resolve) => setTimeout(resolve, ${CHAINED_GAP_MS})))
    .then(() => fetch("/api/settle-probe-2", { method: "POST" }))
</script>`;

/** Answers `path` only when the test calls release(), and records when it answered. */
async function holdApi(page: Page, path: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  // Infinity until /api answers, so a navigation before the answer fails the order check
  const answer = { answeredAt: Number.POSITIVE_INFINITY, release: () => release() };
  await page.route(path, async (route) => {
    await held;
    answer.answeredAt = Date.now();
    await route.fulfill({ json: {} });
  });
  return answer;
}

/** Gives the browser time to act on a navigation the test has asked for but not awaited.
 * Without the fixture's wait, the navigation happens in this window, before /api answers. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 100));

/**
 * Behavior: the fixture's page.goto() waits for a slow /api request before it
 * leaves the page.
 * - Given a page that has started a POST to /api, which has not answered yet,
 * - when the test goes to a second page, and /api answers a moment later,
 * - then the second page loads only after /api has answered,
 * - and the /api request finishes instead of being aborted, so the fixture
 *   reports no failed request.
 */
test("the fixture waits for a slow /api request before page.goto() navigates away", async ({ page }) => {
  let nextPageAt = 0;
  await page.route("**/settle-probe/first", (route) =>
    route.fulfill({ contentType: "text/html", body: PROBE_PAGE }),
  );
  const probe = await holdApi(page, "**/api/settle-probe");
  await page.route("**/settle-probe/second", (route) => {
    nextPageAt = Date.now();
    return route.fulfill({ contentType: "text/html", body: "<h1>second</h1>" });
  });

  await page.goto("/settle-probe/first");
  const navigation = page.goto("/settle-probe/second");
  await tick();
  probe.release();
  await navigation;

  await expect(page.getByRole("heading", { name: "second" })).toBeVisible();
  expect(nextPageAt, "the next page loads only after /api answered").toBeGreaterThanOrEqual(probe.answeredAt);
});

/**
 * Behavior: the fixture's page.reload() waits for a slow /api request before
 * it reloads the page.
 * - Given a page that has started a POST to /api, which has not answered yet,
 * - when the test reloads the page, and /api answers a moment later,
 * - then the page loads again only after /api has answered,
 * - and the /api request finishes instead of being aborted, so the fixture
 *   reports no failed request.
 */
test("the fixture waits for a slow /api request before page.reload() reloads the page", async ({ page }) => {
  let reloadedAt = 0;
  let loads = 0;
  // The first load starts the /api request; the reload serves a page without it
  await page.route("**/settle-probe/first", (route) => {
    loads += 1;
    if (loads === 1) return route.fulfill({ contentType: "text/html", body: PROBE_PAGE });
    reloadedAt = Date.now();
    return route.fulfill({ contentType: "text/html", body: "<h1>reloaded</h1>" });
  });
  const probe = await holdApi(page, "**/api/settle-probe");

  await page.goto("/settle-probe/first");
  const reload = page.reload();
  await tick();
  probe.release();
  await reload;

  await expect(page.getByRole("heading", { name: "reloaded" })).toBeVisible();
  expect(reloadedAt, "the page reloads only after /api answered").toBeGreaterThanOrEqual(probe.answeredAt);
});

/**
 * Behavior: the fixture's page.goto() also waits for an /api request that the
 * page starts right after another one answers.
 * - Given a page that has started a POST to /api, which has not answered yet,
 *   and that starts a second POST 50 ms after the first answers,
 * - when the test goes to a second page, and the first /api call answers a
 *   moment later,
 * - then the second page loads only after the second /api call has answered,
 *   because the fixture waits for /api to stay quiet, not only for nothing to
 *   be pending,
 * - and neither /api request is aborted, so the fixture reports no failed request.
 */
test("the fixture waits for an /api request that starts right after another one answers", async ({
  page,
}) => {
  let nextPageAt = 0;
  let secondAnsweredAt = Number.POSITIVE_INFINITY;
  await page.route("**/settle-probe/first", (route) =>
    route.fulfill({ contentType: "text/html", body: CHAINED_PAGE }),
  );
  const probe = await holdApi(page, "**/api/settle-probe");
  await page.route("**/api/settle-probe-2", (route) => {
    secondAnsweredAt = Date.now();
    return route.fulfill({ json: {} });
  });
  await page.route("**/settle-probe/second", (route) => {
    nextPageAt = Date.now();
    return route.fulfill({ contentType: "text/html", body: "<h1>second</h1>" });
  });

  await page.goto("/settle-probe/first");
  const navigation = page.goto("/settle-probe/second");
  await tick();
  probe.release();
  await navigation;

  await expect(page.getByRole("heading", { name: "second" })).toBeVisible();
  expect(nextPageAt, "the next page loads only after the second /api call answered").toBeGreaterThanOrEqual(
    secondAnsweredAt,
  );
});
