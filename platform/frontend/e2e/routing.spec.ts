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

/* Routing in a real browser: URLs survive a reload, and a signed-out deep
 * link, or a session that expires on a page, comes back to its page after
 * sign-in. */
import type { AdminUser, User } from "../src/lib/api/types";
import { expect, stubSignedInApp, test, type ErrorBody } from "./fixtures";

const USER: User = { identifier: "someone", role: "user", provider: "local" };

test("a page keeps its URL across a reload", async ({ page }) => {
  await stubSignedInApp(page);
  await page.route("/api/auth/me", (route) => route.fulfill({ json: USER }));
  await page.goto("/");

  await page.getByRole("link", { name: "Approval Queue" }).click();
  await expect(page).toHaveURL("/approval-queue");
  await page.reload();

  await expect(page).toHaveURL("/approval-queue");
  await expect(page.getByRole("link", { name: "Approval Queue" })).toHaveAttribute("aria-current", "page");
});

test("a ?prompt= link fills the composer, and the param leaves the URL", async ({ page }) => {
  await stubSignedInApp(page);
  await page.route("/api/auth/me", (route) => route.fulfill({ json: USER }));
  await page.goto("/?prompt=Summarize%20the%20report");

  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("Summarize the report");
  await expect(page).toHaveURL("/");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("");
});

test("a signed-out deep link returns to its page after sign-in", async ({ page }) => {
  await stubSignedInApp(page);
  await page.route("/api/auth/login", (route) => route.fulfill({ json: { user: USER } }));
  await page.goto("/approval-queue");

  await expect(page).toHaveURL("/login?next=%2Fapproval-queue");
  await page.getByRole("textbox", { name: "Username" }).fill("someone");
  await page.getByLabel("Password").fill("the-password");
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL("/approval-queue");
  await expect(page.getByRole("link", { name: "Approval Queue" })).toHaveAttribute("aria-current", "page");
});

test("a request that finds the session gone goes to Login, then back to the page after sign-in", async ({
  page,
}) => {
  const ADMIN: User = { ...USER, role: "admin" };
  await stubSignedInApp(page);
  // The session expires between the first users list and the next one. Until
  // the user signs in again, everything that checks it gets a 401
  let usersRequests = 0;
  let expired = false;
  const gone = { status: 401, json: { detail: "Not authenticated" } satisfies ErrorBody };
  await page.route("/api/auth/me", (route) =>
    expired ? route.fulfill(gone) : route.fulfill({ json: ADMIN }),
  );
  await page.route("/api/auth/login", (route) => {
    expired = false;
    return route.fulfill({ json: { user: ADMIN } });
  });
  await page.route("/api/admin/users", (route) => {
    if (++usersRequests === 2) expired = true;
    return expired ? route.fulfill(gone) : route.fulfill({ json: [] satisfies AdminUser[] });
  });
  // An event stream that stays open, so chat's own lost-session check (which
  // runs when the stream closes) can't be what sends the user to Login
  await page.route("/api/events", () => {});

  await page.goto("/org-settings");
  await expect(page.getByText("No users yet.")).toBeVisible();
  // Reloading the page refetches the list. The session is still known on that
  // first check, so it's the users list's 401 that has to send the user to Login
  await page.reload();

  await expect(page).toHaveURL("/login?next=%2Forg-settings%2Fmembers");
  await page.getByRole("textbox", { name: "Username" }).fill("someone");
  await page.getByLabel("Password").fill("the-password");
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL("/org-settings/members");
  await expect(page.getByText("No users yet.")).toBeVisible();
});
