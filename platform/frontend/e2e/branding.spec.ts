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

/* Branding in a real browser, in the built app: what a settings page saves
 * reaches the sidebar header and the browser tab, which is the only effect a
 * user sees until the branding API lands. The cards' own behavior is in
 * their component tests (ProjectBrandingTab.dom.test.tsx,
 * OrgBrandingTab.dom.test.tsx). */
import type { Page } from "@playwright/test";
import type { AdminUser, User } from "../src/lib/api/types";
import { expect, stubSignedInApp, test } from "./fixtures";

const USER: User = { identifier: "someone", role: "user", provider: "local" };

async function openSignedIn(page: Page, path: string, user: User = USER) {
  await stubSignedInApp(page);
  await page.route("/api/auth/me", (route) => route.fulfill({ json: user }));
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/**
 * Records any prompt the page shows and dismisses it, so a prompt that
 * shouldn't appear fails the test with its message rather than hanging it.
 */
function recordPrompts(page: Page) {
  const prompts: string[] = [];
  page.on("dialog", (dialog) => {
    prompts.push(dialog.message());
    void dialog.dismiss();
  });
  return prompts;
}

/**
 * Behavior: saving the project's name and short name shows them in the
 * sidebar header and the browser tab, and leaving afterwards doesn't ask.
 * - Given a signed-in user on Project settings › Branding & customization,
 * - when they change the project name and short name and click Save,
 * - then the sidebar header shows the new name, the browser tab shows the
 *   new name, the save bar goes away,
 * - and moving to another page doesn't ask about unsaved changes.
 */
test("saving the project name and short name updates the sidebar and the browser tab", async ({ page }) => {
  await openSignedIn(page, "/project-settings/branding");
  const sidebar = page.getByRole("complementary");
  await expect(sidebar.getByRole("button", { name: /\bPrometheus\b.*Switch project$/ })).toBeVisible();
  await expect(page).toHaveTitle("Prometheus");

  const panel = page.getByRole("tabpanel", { name: "Branding & customization" });
  await panel.getByRole("textbox", { name: "Project name" }).fill("Core Physics");
  await panel.getByRole("textbox", { name: "Short name" }).fill("CP");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(sidebar.getByRole("button", { name: /\bCore Physics\b.*Switch project$/ })).toBeVisible();
  await expect(page).toHaveTitle("Core Physics");
  await expect(page.getByRole("region", { name: "Save changes" })).toBeHidden();

  const prompts = recordPrompts(page);
  await page.getByRole("link", { name: "Approval Queue", exact: true }).click();
  await expect(page).toHaveURL("/approval-queue");
  expect(prompts).toEqual([]);
  // Still saved for the session after leaving the page
  await expect(sidebar.getByRole("button", { name: /\bCore Physics\b.*Switch project$/ })).toBeVisible();
});

/**
 * Behavior: saving the org's name shows it in the sidebar header, and leaving
 * afterwards doesn't ask.
 * - Given a signed-in admin on Org settings › Branding & customization,
 * - when they change the org name and click Save,
 * - then the sidebar header shows the new org name above the project name,
 *   the save bar goes away,
 * - and moving to another page doesn't ask about unsaved changes.
 */
test("saving the org name updates the sidebar header", async ({ page }) => {
  // Org settings loads the users list as it opens
  await page.route("/api/admin/users", (route) => route.fulfill({ json: [] satisfies AdminUser[] }));
  await openSignedIn(page, "/org-settings/branding", { ...USER, role: "admin" });
  const sidebar = page.getByRole("complementary");
  await expect(sidebar.getByText("Demo Lab", { exact: true })).toBeVisible();

  const panel = page.getByRole("tabpanel", { name: "Branding & customization" });
  await panel.getByRole("textbox", { name: "Name" }).fill("Sample Research Lab");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(sidebar.getByText("Sample Research Lab", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Save changes" })).toBeHidden();

  const prompts = recordPrompts(page);
  await page.getByRole("link", { name: "Approval Queue", exact: true }).click();
  await expect(page).toHaveURL("/approval-queue");
  expect(prompts).toEqual([]);
  await expect(sidebar.getByText("Sample Research Lab", { exact: true })).toBeVisible();
});

/**
 * Behavior: saved branding, logo included, stays after a reload, because it's
 * kept in this browser (PPLT-643).
 * - Given a signed-in user on Project settings › Branding & customization,
 * - when they change the project name, choose a logo and click Save,
 * - and then reload the page,
 * - then the sidebar header and the browser tab still show the saved name,
 *   the Name field starts from it, and the sidebar shows the saved logo.
 *
 * Why end-to-end: it's the only place a real reload clears the app's memory,
 * so only here does the name come back from IndexedDB.
 */
test("saved branding, logo included, comes back after a reload", async ({ page }) => {
  await openSignedIn(page, "/project-settings/branding");
  const sidebar = page.getByRole("complementary");
  const panel = page.getByRole("tabpanel", { name: "Branding & customization" });

  await panel.getByRole("textbox", { name: "Project name" }).fill("Core Physics");
  await panel.getByRole("textbox", { name: "Short name" }).fill("CP");
  await panel.getByLabel("Choose a file").setInputFiles({
    name: "logo.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>',
    ),
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sidebar.getByRole("button", { name: /\bCore Physics\b.*Switch project$/ })).toBeVisible();
  await expect(sidebar.getByTestId("brand-logo")).toBeVisible();

  // The save is written to IndexedDB as it happens; give it a moment to land
  await expect
    .poll(() => page.evaluate(storedValue, ["project:prometheus", "projectName"]))
    .toBe("Core Physics");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await expect(sidebar.getByRole("button", { name: /\bCore Physics\b.*Switch project$/ })).toBeVisible();
  await expect(page).toHaveTitle("Core Physics");
  await expect(panel.getByRole("textbox", { name: "Project name" })).toHaveValue("Core Physics");
  const logo = sidebar.getByTestId("brand-logo");
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
});

/**
 * One stored value IndexedDB holds for this browser, read in the page:
 * `field` of the entry under `key` ("project:prometheus" for a project's
 * branding, "shell" for the org's and the picked project).
 */
function storedValue([key, field]: string[]): Promise<unknown> {
  return new Promise((resolve) => {
    const open = indexedDB.open("prometheus-branding", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("branding");
    open.onsuccess = () => {
      const get = open.result.transaction("branding").objectStore("branding").get(key);
      get.onsuccess = () =>
        resolve((get.result as { values?: Record<string, unknown> } | undefined)?.values?.[field]);
      get.onerror = () => resolve(undefined);
    };
    open.onerror = () => resolve(undefined);
  });
}

/**
 * Behavior: the picked project stays picked after a reload (PPLT-627).
 * - Given a signed-in user who picked ONIQS in the sidebar,
 * - when they reload the page,
 * - then the sidebar, the browser tab's title and icon still show ONIQS.
 * Why end-to-end: only a real reload shows the pick is kept in this browser.
 * The menu and the swap without a reload are ProjectSwitcher's component tests.
 */
test("the picked project survives a reload", async ({ page }) => {
  await openSignedIn(page, "/approval-queue");
  const sidebar = page.getByRole("complementary");
  await sidebar.getByRole("button", { name: /\bPrometheus\b.*Switch project$/ }).click();
  await page.getByRole("menu", { name: "Projects" }).getByRole("menuitemradio", { name: "ONIQS" }).click();

  // The pick is written to IndexedDB as it happens; give it a moment to land
  await expect.poll(() => page.evaluate(storedValue, ["shell", "projectId"])).toBe("oniqs");
  await page.reload();
  await expect(sidebar.getByRole("button", { name: /\bONIQS\b.*Switch project$/ })).toBeVisible();
  await expect(page).toHaveTitle("ONIQS");
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/brands/oniqs-placeholder.svg");
});
