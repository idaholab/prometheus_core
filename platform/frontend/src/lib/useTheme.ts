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

/* The app theme. The user picks a ThemeChoice (System, Light or Dark), saved in
 * localStorage; the resolved Theme goes on <html data-theme>, which the CSS and
 * the theme-aware viewers read. The inline script in index.html applies the
 * saved choice before the app loads, so keep its storage key and logic in step
 * with this file (useTheme.dom.test.tsx checks they agree). */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
export type ThemeChoice = "system" | Theme;

export const THEME_STORAGE_KEY = "prometheus-theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";

function isChoice(value: unknown): value is ThemeChoice {
  return value === "system" || value === "light" || value === "dark";
}

/** The saved choice, or System when nothing valid is saved or storage is blocked. */
export function readStoredChoice(): ThemeChoice {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isChoice(value) ? value : "system";
  } catch {
    return "system";
  }
}

function getSystemTheme(): Theme {
  return window.matchMedia?.(DARK_QUERY).matches === false ? "light" : "dark";
}

export function resolveTheme(choice: ThemeChoice): Theme {
  return choice === "system" ? getSystemTheme() : choice;
}

function applyTheme(theme: Theme) {
  if (document.documentElement.getAttribute("data-theme") !== theme) {
    document.documentElement.setAttribute("data-theme", theme);
  }
}

let currentChoice: ThemeChoice | null = null;
const listeners = new Set<() => void>();

function getChoice(): ThemeChoice {
  currentChoice ??= readStoredChoice();
  return currentChoice;
}

function updateChoice(next: ThemeChoice) {
  const changed = next !== currentChoice;
  currentChoice = next;
  applyTheme(resolveTheme(next));
  if (changed) listeners.forEach((listener) => listener());
}

/** Saves the choice and applies it. A blocked localStorage still applies it for this page. */
export function setThemeChoice(next: ThemeChoice) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Storage blocked or full: the choice lasts until the page is closed.
  }
  updateChoice(next);
}

/**
 * Applies the saved choice and keeps it current: follows the OS setting while
 * the choice is System (including OS schedules that switch by time of day), and
 * picks up a choice made in another tab. Call once at startup; returns a cleanup.
 */
export function startThemeSync(): () => void {
  updateChoice(readStoredChoice());

  const media = window.matchMedia?.(DARK_QUERY);
  const onSystemChange = () => {
    if (getChoice() === "system") applyTheme(getSystemTheme());
  };
  // A browser can hold back the change event while the tab sleeps, so check
  // again when the tab comes back.
  const onVisible = () => {
    if (document.visibilityState === "visible") onSystemChange();
  };
  const onStorage = (event: StorageEvent) => {
    // key is null when another tab clears all of storage.
    if (event.key === THEME_STORAGE_KEY || event.key === null) updateChoice(readStoredChoice());
  };

  media?.addEventListener?.("change", onSystemChange);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("storage", onStorage);
  return () => {
    media?.removeEventListener?.("change", onSystemChange);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("storage", onStorage);
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The user's choice (System, Light or Dark) and a setter that saves it. */
export function useThemeChoice(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const choice = useSyncExternalStore(subscribe, getChoice);
  return [choice, setThemeChoice];
}

function readTheme(): Theme {
  const attr = document.documentElement.getAttribute("data-theme");
  return attr === "light" ? "light" : attr === "dark" ? "dark" : getSystemTheme();
}

/**
 * The theme in effect, for theme-aware viewers. The setter saves it as the user's choice.
 *
 * It watches data-theme rather than the choice store: the store only changes when
 * the choice does, while with System chosen an OS switch changes data-theme alone.
 * data-theme is also what the CSS reads, so a viewer can't drift from the page.
 */
export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(() => {
    const initial = readTheme();
    if (!document.documentElement.hasAttribute("data-theme")) {
      applyTheme(initial);
    }
    return initial;
  });

  useEffect(() => {
    const observer = new MutationObserver(() => setThemeState(readTheme()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  const setTheme = useCallback((next: Theme) => setThemeChoice(next), []);

  return [theme, setTheme];
}
