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

/* The loader in index.html (Figma column L): it shows before any JavaScript,
 * in the saved theme, until the first screen renders. Most tests block the
 * app's scripts, so the page stays on the loader as it does on a slow network,
 * and move its CSS animations on to see the 4 s and 15 s messages. */
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

/** Stops the app's scripts, so the page is what index.html alone paints. */
const blockScripts = (page: Page) =>
  page.route(
    (url) => url.pathname.endsWith(".js"),
    (route) => route.abort(),
  );

/** Moves every CSS animation on the page to `ms` after the page started. */
const advance = (page: Page, ms: number) =>
  page.evaluate((at) => document.getAnimations().forEach((animation) => (animation.currentTime = at)), ms);

/** Stops every CSS animation at `ms` after the page started. */
const freeze = (page: Page, ms: number) =>
  page.evaluate(
    (at) =>
      document.getAnimations().forEach((animation) => {
        animation.pause();
        animation.currentTime = at;
      }),
    ms,
  );

const loader = (page: Page) => page.getByRole("main", { name: "Loading Prometheus" });

/**
 * How many pixels of the loader, as it shows on screen, are the color of a lit
 * agent in the dark theme (primary-ink, #818cf8). Nothing else in the loader is
 * that color: the hub and the logo are primary, and the links are primary-ink
 * mixed with the background. The constellation is decorative (aria-hidden), so
 * it is read from a screenshot rather than found by role.
 */
async function litAgentPixels(page: Page): Promise<number> {
  const png = (await loader(page).screenshot()).toString("base64");
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let lit = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (Math.abs(data[i] - 129) + Math.abs(data[i + 1] - 140) + Math.abs(data[i + 2] - 248) < 40) lit++;
    }
    return lit;
  }, png);
}

for (const theme of ["light", "dark"] as const) {
  test(`before any JavaScript, the loader shows in the saved ${theme} theme`, async ({ page }) => {
    // The OS says the opposite, so a loader that ignored the saved theme would show it
    await page.emulateMedia({ colorScheme: theme === "light" ? "dark" : "light" });
    await page.addInitScript((choice) => localStorage.setItem("prometheus-theme", choice), theme);
    await blockScripts(page);
    await page.goto("/");

    await expect(page.getByRole("status")).toHaveText("Starting Prometheus");
    await expect(page.getByText("Prometheus", { exact: true })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    // The theme's base-100 (src/index.css), which the app's pages sit on
    await expect(loader(page)).toHaveCSS(
      "background-color",
      theme === "light" ? "oklch(0.98 0.003 247.858)" : "oklch(0.20768 0.039 265.754)",
    );
  });
}

test("its first frame is in the theme the app then renders in, with nothing to swap", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() => {
    localStorage.setItem("prometheus-theme", "dark");
    // The loader's background the moment it's in the page, before the first paint
    new MutationObserver((_, observer) => {
      const element = document.querySelector('main[aria-label="Loading Prometheus"]');
      if (!element) return;
      (window as { firstBackground?: string }).firstBackground = getComputedStyle(element).backgroundColor;
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  const first = await page.evaluate(() => (window as { firstBackground?: string }).firstBackground);
  expect(first).toBe("oklch(0.20768 0.039 265.754)");
  await expect(page.locator("html")).toHaveCSS("background-color", first!);
});

test("it stays up while the sign-in checks run, and is gone once Login renders", async ({ page }) => {
  let answer!: () => void;
  const checked = new Promise<void>((resolve) => (answer = resolve));
  await page.route("/api/auth/me", async (route) => {
    await checked;
    await route.fulfill({ status: 401, json: { detail: "Not authenticated" } });
  });
  await page.goto("/");

  // The router's copy, which React renders while it waits for the checks
  await expect(page.getByRole("status")).toHaveText("Starting Prometheus");

  answer();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(loader(page)).toHaveCount(0);
});

test("after 4 s it says the first load can take a few seconds; after 15 s it offers Reload", async ({
  page,
}) => {
  await blockScripts(page);
  await page.goto("/");
  const hint = page.getByText("Loading the workspace. The first load can take a few seconds.");
  const slow = page.getByText("This is taking longer than usual");
  const reload = page.getByRole("link", { name: "Reload" });
  await expect(hint).toBeHidden();
  await expect(reload).toBeHidden();

  await advance(page, 5_000);
  await expect(hint).toBeVisible();
  await expect(page.getByRole("status")).toBeVisible();
  await expect(slow).toBeHidden();

  await advance(page, 16_000);
  await expect(slow).toBeVisible();
  await expect(page.getByText("The app hasn't finished loading. Reloading usually fixes it.")).toBeVisible();
  await expect(hint).toBeHidden();
  await expect(page.getByRole("status")).toBeHidden();

  // A plain link to the same page, so it works even when the app's JavaScript failed
  const reloaded = page.waitForRequest((request) => request.isNavigationRequest());
  await reload.click();
  expect(new URL((await reloaded).url()).pathname).toBe("/");
});

test("with reduced motion the constellation stands still, every agent lit", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await blockScripts(page);
  await page.goto("/");
  await expect(page.getByRole("status")).toBeVisible();

  // Stands still: the loader looks the same a moment later
  const first = await loader(page).screenshot();
  await page.waitForTimeout(600);
  expect(await loader(page).screenshot()).toEqual(first);
  const stillLit = await litAgentPixels(page);

  // Every agent lit: as many lit pixels as the moving loader shows at 1.6 s,
  // when all six are lit, and far more than at the start of its loop. Within
  // 5 %, for edge pixels; one agent unlit would be a sixth fewer
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "no-preference" });
  await freeze(page, 0);
  const noneLit = await litAgentPixels(page);
  await freeze(page, 1_600);
  const allLit = await litAgentPixels(page);
  expect(allLit).toBeGreaterThan(0);
  expect(noneLit).toBeLessThan(allLit / 10);
  expect(Math.abs(stillLit - allLit)).toBeLessThan(allLit * 0.05);
});

test("it fits a 320 px wide phone, Reload included", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await blockScripts(page);
  await page.goto("/");
  await advance(page, 16_000);

  await expect(page.getByRole("link", { name: "Reload" })).toBeInViewport();
  const overflows = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflows).toBe(false);
});

test("it requests nothing of its own: no images, fonts or scripts beyond the app's", async ({ page }) => {
  const requested: string[] = [];
  page.on("request", (request) => requested.push(new URL(request.url()).pathname));
  await blockScripts(page);
  await page.goto("/");
  await advance(page, 16_000);
  await expect(page.getByRole("link", { name: "Reload" })).toBeVisible();

  // The page, the favicon and the app's own build output, which the page loads with or without the loader
  expect(requested.filter((p) => p !== "/" && p !== "/favicon.png" && !p.startsWith("/assets/"))).toEqual([]);
});
