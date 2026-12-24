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

/* What the project Theme card last saved, kept in this browser
 * (lib/brandingStorage) until the branding API stores it. Nothing outside the
 * card reads it until then. It's reset after each test (lib/sessionState),
 * not on sign-out, and goes when the API lands. */
import { matchesShape, storeBranding, type StoredBrandingEntry } from "@/lib/brandingStorage";
import { registerSessionReset } from "@/lib/sessionState";
import { PLACEHOLDER_PROJECT_THEME } from "./themePlaceholders";
import { STATUS_TONES } from "./themeColors";
import type { ProjectTheme, ThemeMode } from "./themeTypes";

/** G′.6's project: a Custom theme with Linked on in both sets. */
const PLACEHOLDER_SAVED: ProjectTheme = {
  preset: "custom",
  linked: { dark: true, light: true },
  colors: PLACEHOLDER_PROJECT_THEME,
};

let saved = PLACEHOLDER_SAVED;

/** The last saved theme, or the placeholder project's before any save. */
export function savedProjectTheme(): ProjectTheme {
  return saved;
}

/** The key the project theme's entry has in lib/brandingStorage. */
export const PROJECT_THEME_STORAGE_KEY = "projectTheme";

/** Keeps the theme, in this browser too. */
export function saveProjectTheme(theme: ProjectTheme): void {
  saved = theme;
  void storeBranding(PROJECT_THEME_STORAGE_KEY, { values: { theme }, logos: {} });
}

const HEX = /^#[0-9A-F]{6}$/i;

/**
 * Whether a stored value is a theme: the right shape, and every color six hex
 * digits ("#RRGGBB"), the unlocked status colors included. Colors go into CSS
 * and the contrast math, so a value from an older app or edited by hand that
 * isn't one is turned away, whole.
 */
export function isStoredTheme(value: unknown): value is ProjectTheme {
  return (
    matchesShape(value, PLACEHOLDER_SAVED) &&
    Object.values(value.colors).every((set) => Object.values(set).every((color) => HEX.test(color))) &&
    isStoredStatus((value as { status?: unknown }).status)
  );
}

/** Left out, or for each set a map from a status tone to a "#RRGGBB" color. */
function isStoredStatus(status: unknown): boolean {
  if (status === undefined) return true;
  if (typeof status !== "object" || status === null) return false;
  return Object.entries(status).every(
    ([mode, set]) =>
      (["dark", "light"] as ThemeMode[]).includes(mode as ThemeMode) &&
      typeof set === "object" &&
      set !== null &&
      Object.entries(set).every(
        ([tone, color]) =>
          (STATUS_TONES as readonly string[]).includes(tone) && typeof color === "string" && HEX.test(color),
      ),
  );
}

/** Puts back the theme this browser last stored, as the app starts. One that doesn't look like a theme is ignored. */
export function restoreProjectTheme(entry: StoredBrandingEntry | undefined): void {
  const theme = entry?.values.theme;
  if (isStoredTheme(theme)) saved = theme;
}

/** Back to the placeholder project's theme: after each test, and before each story. */
export function resetSavedProjectTheme(): void {
  saved = PLACEHOLDER_SAVED;
}
registerSessionReset(resetSavedProjectTheme);
