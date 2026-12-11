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

/* What the project Theme card last saved, kept for the session until the
 * branding API stores it. Nothing outside the card reads it until then. It's
 * reset when the session ends and after each test (lib/sessionState), and
 * goes when the API lands. */
import { registerSessionReset } from "@/lib/sessionState";
import { PLACEHOLDER_PROJECT_THEME } from "./themePlaceholders";
import type { ProjectTheme } from "./themeTypes";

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

/** Keeps the theme for the session. */
export function saveProjectTheme(theme: ProjectTheme): void {
  saved = theme;
}

/** Back to the placeholder project's theme: on sign-out, after each test, and before each story. */
export function resetSavedProjectTheme(): void {
  saved = PLACEHOLDER_SAVED;
}
registerSessionReset(resetSavedProjectTheme);
