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

/* Shared setup for the full-stack specs. Import `test` and `expect` from here.
 *
 * Unlike ../fixtures.ts, nothing is faked: /api reaches the real backend. What
 * this adds is the same "fail on what nobody checked" idea: a test fails if
 * the page throws, or if an /api request fails or is refused (any status of 400
 * or more), even when the screen still looks fine. Before each page.goto() and
 * page.reload() it waits until no /api request is in flight and /api has been
 * quiet for 100 ms, and it fails a request still pending after 10 s. Other
 * full-page navigations (goBack, goForward, a click that loads a new document)
 * do not wait. */
import { expect, test as base, type Page, type Request } from "@playwright/test";

/** A 401 before signing in, and an unknown chat's /resume, are expected answers, not faults. */
const EXPECTED = [/\/api\/auth\/me$/, /\/api\/conversations\/[^/]+\/resume$/];

/* 6x the longest gap in the bootstrap chain seen in the CI trace. A longer gap
 * between chained /api calls brings the race back: raise it if a page adds a delayed fetch. */
const QUIET_MS = 100;
const SETTLE_TIMEOUT_MS = 10_000;

/** The /api requests the fixture checks. The event stream stays open, and is cut on purpose. */
const watched = (url: URL) => url.pathname.startsWith("/api/") && url.pathname !== "/api/events";

function watch(page: Page) {
  const problems: string[] = [];
  const pending = new Set<Request>();
  /** Requests settle() gave up on: already reported, so the navigation that cuts them adds nothing. */
  const abandoned = new Set<Request>();
  let lastEvent = 0;
  const touch = () => (lastEvent = Date.now());
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("request", (request) => {
    if (watched(new URL(request.url()))) {
      pending.add(request);
      touch();
    }
  });
  page.on("requestfinished", (request) => {
    if (pending.delete(request)) touch();
  });
  page.on("requestfailed", (request) => {
    if (pending.delete(request)) touch();
    const url = new URL(request.url());
    if (watched(url) && !abandoned.has(request)) {
      problems.push(`request failed: ${request.method()} ${url.pathname} (${request.failure()?.errorText})`);
    }
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/api/") || EXPECTED.some((pattern) => pattern.test(url.pathname))) return;
    const status = response.status();
    if (status >= 400)
      problems.push(
        `${status >= 500 ? "server error" : "request refused"}: ${status} ${response.request().method()} ${url.pathname}`,
      );
  });

  /** Waits until no /api request is in flight, so our own navigation cuts none. */
  async function settle(): Promise<void> {
    const deadline = Date.now() + SETTLE_TIMEOUT_MS;
    while (pending.size > 0 || Date.now() - lastEvent < QUIET_MS) {
      if (Date.now() > deadline) {
        if (pending.size === 0) {
          problems.push(`no ${QUIET_MS} ms quiet period on /api in ${SETTLE_TIMEOUT_MS / 1000} s`);
          return;
        }
        const names = [...pending].map((request) => `${request.method()} ${new URL(request.url()).pathname}`);
        problems.push(`request still pending after ${SETTLE_TIMEOUT_MS / 1000} s: ${names.join(", ")}`);
        for (const request of pending) abandoned.add(request);
        pending.clear();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  return { problems, settle };
}

export const test = base.extend({
  page: async ({ page }, provide) => {
    const { problems, settle } = watch(page);
    const goto = page.goto.bind(page);
    const reload = page.reload.bind(page);
    page.goto = async (...args: Parameters<Page["goto"]>) => {
      await base.step("wait for /api to settle", settle, { box: true });
      return goto(...args);
    };
    page.reload = async (...args: Parameters<Page["reload"]>) => {
      await base.step("wait for /api to settle", settle, { box: true });
      return reload(...args);
    };
    await provide(page);
    expect(problems, "page errors or failed /api requests during the test").toEqual([]);
  },
});

export { expect };
