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

/* What every accessibility check checks, and how: the WCAG tags axe runs, the
 * rules turned off, and the themes each check runs in. The Storybook checks
 * (.storybook/preview.tsx, storyProjects.ts) and the screen scans
 * (e2e/full/a11y.spec.ts) read them from here, and nothing else sets them, so a
 * rule or theme added here is checked everywhere. See the README's
 * "Accessibility checks".
 *
 * vitest.storybook.config.ts is type-checked apart from src, so it can't import
 * this; it spells the themes out, and storyProjects.test.ts checks its copy
 * against A11Y_THEMES. */

/** WCAG 2.1 AA, and the A rules under it: the level the platform must meet. */
export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] as const;

/** An axe rule no check runs, and why. Turn one off only when it can't be
 * right for this app, never to hide a problem: a real problem goes in a
 * check's known issues, with a backlog item. */
export interface DisabledRule {
  /** The axe rule id, such as "color-contrast". */
  id: string;
  reason: string;
}

export const DISABLED_RULES: readonly DisabledRule[] = [];

/** Every theme the app has. Contrast differs between them, so each check runs in each. */
export const A11Y_THEMES = ["light", "dark"] as const;
export type A11yTheme = (typeof A11Y_THEMES)[number];

/** The options every check passes to axe.run: only the WCAG tags, without the
 * disabled rules. */
export const AXE_RUN_OPTIONS = {
  runOnly: { type: "tag" as const, values: [...WCAG_TAGS] },
  rules: Object.fromEntries(DISABLED_RULES.map((rule) => [rule.id, { enabled: false }])),
};
