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

/* The saved theme choice: what it applies, the System fallback, the live OS
 * change, other tabs, and the pre-paint script in index.html. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

type ThemeModule = typeof import("./useTheme");

/** A matchMedia whose dark setting the test flips, firing "change" like the OS does. */
function fakeOs(dark: boolean) {
  const listeners = new Set<() => void>();
  const media = {
    get matches() {
      return dark;
    },
    media: "(prefers-color-scheme: dark)",
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal("matchMedia", () => media);
  return {
    setDark(next: boolean) {
      dark = next;
      listeners.forEach((listener) => listener());
    },
  };
}

const html = document.documentElement;
let stop: (() => void) | undefined;

/** A fresh copy of the module, since it holds the current choice. */
async function load(): Promise<ThemeModule> {
  vi.resetModules();
  const theme = await import("./useTheme");
  stop = theme.startThemeSync();
  return theme;
}

beforeEach(() => {
  localStorage.clear();
  html.removeAttribute("data-theme");
});

afterEach(() => {
  stop?.();
  stop = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("with nothing saved, the choice is System and follows the OS", async () => {
  fakeOs(false);
  const { readStoredChoice } = await load();
  expect(readStoredChoice()).toBe("system");
  expect(html).toHaveAttribute("data-theme", "light");
});

test.each(["light", "dark"] as const)(
  "choosing %s applies it and saves it for the next load",
  async (choice) => {
    fakeOs(choice !== "dark");
    const { setThemeChoice } = await load();

    setThemeChoice(choice);
    expect(html).toHaveAttribute("data-theme", choice);
    expect(localStorage.getItem("prometheus-theme")).toBe(choice);

    html.removeAttribute("data-theme");
    await load();
    expect(html).toHaveAttribute("data-theme", choice);
  },
);

test("choosing System saves it and applies the OS theme", async () => {
  fakeOs(true);
  localStorage.setItem("prometheus-theme", "light");
  const { setThemeChoice } = await load();

  setThemeChoice("system");
  expect(localStorage.getItem("prometheus-theme")).toBe("system");
  expect(html).toHaveAttribute("data-theme", "dark");
});

test("an unknown saved value falls back to System", async () => {
  fakeOs(true);
  localStorage.setItem("prometheus-theme", "sepia");
  const { readStoredChoice } = await load();
  expect(readStoredChoice()).toBe("system");
  expect(html).toHaveAttribute("data-theme", "dark");
});

test("blocked localStorage falls back to System, and a choice still applies for the page", async () => {
  fakeOs(false);
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  const { readStoredChoice, setThemeChoice } = await load();

  expect(readStoredChoice()).toBe("system");
  expect(html).toHaveAttribute("data-theme", "light");
  expect(() => setThemeChoice("dark")).not.toThrow();
  expect(html).toHaveAttribute("data-theme", "dark");
});

test("with System chosen, an OS switch changes the theme without a reload", async () => {
  const os = fakeOs(false);
  await load();
  expect(html).toHaveAttribute("data-theme", "light");

  os.setDark(true);
  expect(html).toHaveAttribute("data-theme", "dark");
  os.setDark(false);
  expect(html).toHaveAttribute("data-theme", "light");
});

test("with Light or Dark chosen, an OS switch leaves the theme alone", async () => {
  const os = fakeOs(false);
  const { setThemeChoice } = await load();
  setThemeChoice("light");

  os.setDark(true);
  expect(html).toHaveAttribute("data-theme", "light");
});

test("an OS switch missed while the tab was hidden applies when it comes back", async () => {
  fakeOs(false);
  await load();
  fakeOs(true); // the setting changed, but no change event reached this page

  document.dispatchEvent(new Event("visibilitychange"));
  expect(html).toHaveAttribute("data-theme", "dark");
});

test("a choice made in another tab applies here", async () => {
  fakeOs(false);
  const { useThemeChoice } = await load();
  const { result } = renderHook(() => useThemeChoice());
  expect(result.current[0]).toBe("system");

  act(() => {
    localStorage.setItem("prometheus-theme", "dark");
    window.dispatchEvent(new StorageEvent("storage", { key: "prometheus-theme", newValue: "dark" }));
  });
  expect(result.current[0]).toBe("dark");
  expect(html).toHaveAttribute("data-theme", "dark");
});

test("useThemeChoice reports the choice and its setter changes it", async () => {
  fakeOs(true);
  const { useThemeChoice } = await load();
  const { result } = renderHook(() => useThemeChoice());

  act(() => result.current[1]("light"));
  expect(result.current[0]).toBe("light");
  expect(html).toHaveAttribute("data-theme", "light");
});

test("useTheme reports the theme in effect and follows a change to it", async () => {
  fakeOs(false);
  html.setAttribute("data-theme", "dark");
  vi.resetModules();
  const { useTheme } = await import("./useTheme");
  const { result } = renderHook(() => useTheme());
  expect(result.current[0]).toBe("dark");

  await act(async () => html.setAttribute("data-theme", "light"));
  expect(result.current[0]).toBe("light");
});

test("useTheme applies the OS theme when nothing has set one yet", async () => {
  fakeOs(false);
  vi.resetModules();
  const { useTheme } = await import("./useTheme");
  const { result } = renderHook(() => useTheme());
  expect(result.current[0]).toBe("light");
  expect(html).toHaveAttribute("data-theme", "light");
});

test("useTheme's setter saves the theme as the choice and applies it", async () => {
  fakeOs(true);
  const { useTheme, useThemeChoice } = await load();
  const { result } = renderHook(() => ({ theme: useTheme(), choice: useThemeChoice() }));
  expect(result.current.theme[0]).toBe("dark");

  await act(async () => result.current.theme[1]("light"));
  expect(localStorage.getItem("prometheus-theme")).toBe("light");
  expect(html).toHaveAttribute("data-theme", "light");
  expect(result.current.theme[0]).toBe("light");
  expect(result.current.choice[0]).toBe("light");
});

const PAGES = ["../../index.html", "../../dev/viewers/index.html"];

/** Runs the inline script in an HTML page's head, as the browser would before paint. */
function runHeadScript(page: string) {
  const source = readFileSync(fileURLToPath(new URL(page, import.meta.url)), "utf8");
  const script = /<script>([\s\S]*?)<\/script>/.exec(source)?.[1];
  expect(script, `${page} has no inline theme script`).toBeDefined();
  new Function(script!)();
}

test.each(PAGES)("%s applies the theme the app would, before the app loads", async (page) => {
  const cases: [string | null, boolean][] = [
    [null, false],
    [null, true],
    ["system", false],
    ["light", true],
    ["dark", false],
    ["sepia", false],
  ];
  for (const [saved, dark] of cases) {
    localStorage.clear();
    if (saved) localStorage.setItem("prometheus-theme", saved);
    fakeOs(dark);

    html.removeAttribute("data-theme");
    runHeadScript(page);
    const fromPage = html.getAttribute("data-theme");

    const { resolveTheme, readStoredChoice } = await load();
    expect(fromPage, `saved ${saved}, OS dark ${dark}`).toBe(resolveTheme(readStoredChoice()));
    stop?.();
  }
});

test.each(PAGES)("%s falls back to the OS theme when localStorage is blocked", (page) => {
  fakeOs(false);
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  runHeadScript(page);
  expect(html).toHaveAttribute("data-theme", "light");
});
