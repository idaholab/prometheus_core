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

/* The theme in a real browser: the saved choice is on the page before it first
 * paints, System follows the OS live, and a choice reaches the other tabs. */
import type { User } from "../src/lib/api/types";
import { expect, stubSignedInApp, test } from "./fixtures";
import type { Page } from "@playwright/test";

const USER: User = { identifier: "someone", role: "user", provider: "local" };

async function openSignedIn(page: Page) {
  await stubSignedInApp(page);
  await page.route("/api/auth/me", (route) => route.fulfill({ json: USER }));
  // Records data-theme as soon as <body> exists, before the first paint and
  // before the app's own script runs.
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.body) return;
      (window as { firstTheme?: string | null }).firstTheme =
        document.documentElement.getAttribute("data-theme");
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

const firstTheme = (page: Page) => page.evaluate(() => (window as { firstTheme?: string | null }).firstTheme);
const theme = (page: Page) => page.locator("html");

async function choose(page: Page, name: "System" | "Light" | "Dark") {
  await page.getByRole("button", { name: /someone/ }).click();
  // The radio itself is visually hidden; the user clicks its label
  const picker = page.getByRole("group", { name: "Theme" });
  await picker.locator("label", { hasText: name }).click();
  await expect(picker.getByRole("radio", { name })).toBeChecked();
}

for (const choice of ["Light", "Dark"] as const) {
  test(`${choice} is applied before the first paint after a hard reload`, async ({ page }) => {
    // The OS says the opposite, so a page that waited for the app would flash it
    await page.emulateMedia({ colorScheme: choice === "Light" ? "dark" : "light" });
    await openSignedIn(page);
    await choose(page, choice);
    await expect(theme(page)).toHaveAttribute("data-theme", choice.toLowerCase());

    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await firstTheme(page)).toBe(choice.toLowerCase());
    await expect(theme(page)).toHaveAttribute("data-theme", choice.toLowerCase());
  });
}

test("with nothing saved, the page starts in the OS theme and follows it live", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openSignedIn(page);
  expect(await firstTheme(page)).toBe("light");

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(theme(page)).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(theme(page)).toHaveAttribute("data-theme", "light");
});

test("a choice made in one tab applies in the other", async ({ page, context }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openSignedIn(page);
  const other = await context.newPage();
  await openSignedIn(other);

  await choose(page, "Light");
  await expect(theme(other)).toHaveAttribute("data-theme", "light");
});
