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

/* The story test projects' names. vitest.storybook.config.ts creates the
 * projects with the same names, spelled out there because that file is
 * type-checked on its own; storyProjects.test.ts checks the two agree. Both
 * take the themes from a11yConfig.ts.
 * a11yWarnings.ts reads the theme back from them. */

import { A11Y_THEMES, type A11yTheme } from "./a11yConfig";

/** The themes the stories run in: every theme the checks share. */
export const STORY_THEMES = A11Y_THEMES;
export type StoryTheme = A11yTheme;

/** A story with this tag has a known accessibility problem on purpose. It's
 * left out of the normal runs and checked in its own project, to prove the
 * checks still find problems. */
export const FIXTURE_TAG = "a11y-fixture";

/** The axe rule the fixture story breaks. */
export const FIXTURE_RULE = "button-name";

const PREFIX = "storybook-";
export const FIXTURE_PROJECT = `${PREFIX}fixture`;

export const themeProject = (theme: StoryTheme) => `${PREFIX}${theme}`;

/** The theme a project ran in, or null for a project that isn't a theme run.
 * Vitest adds " (chromium)" after the name for the browser. */
export function themeOf(project: string): StoryTheme | null {
  const name = project.replace(/ \(.*\)$/, "");
  return STORY_THEMES.find((theme) => themeProject(theme) === name) ?? null;
}

export const isFixtureProject = (project: string) => project.replace(/ \(.*\)$/, "") === FIXTURE_PROJECT;
