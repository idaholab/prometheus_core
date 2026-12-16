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

// Story tests (PPLT-510): every story renders in Chromium and axe checks it
// against WCAG 2.1 AA, once in each theme. `npm run test:storybook` runs them;
// they need a browser, so they're kept out of `npm test`.
import path from "path";
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig, mergeConfig } from "vitest/config";
import appConfig from "./vite.config.ts";

const configDir = path.join(import.meta.dirname, ".storybook");

// The names below are also in src/test/storyProjects.ts, which the warnings
// reporter uses to read the theme back; storyProjects.test.ts checks they agree.
// They aren't imported from there because this file is type-checked on its own
// (tsconfig.node.json), apart from src. The themes are A11Y_THEMES, the
// shared accessibility settings' (src/test/a11yConfig.ts), which the test also
// checks this copy against.
const STORY_THEMES = ["light", "dark"] as const;
const FIXTURE_TAG = "a11y-fixture";
const FIXTURE_PROJECT = "storybook-fixture";
const themeProject = (theme: string) => `storybook-${theme}`;

/** A fresh browser setting per project: Vitest names each project's browser
 * instance in place, so projects can't share one object. */
const browser = () => ({
  enabled: true,
  headless: true,
  provider: playwright(),
  instances: [{ browser: "chromium" as const }],
});

export default mergeConfig(
  // The app's plugins and aliases; its own test projects are replaced below
  { ...appConfig, test: undefined },
  defineConfig({
    test: {
      // "todo" stories pass, so a11yWarnings lists their known violations after the run
      reporters: ["default", path.join(import.meta.dirname, "src/test/a11yWarnings.ts")],
      projects: [
        ...STORY_THEMES.map((theme) => ({
          extends: true as const,
          plugins: [
            storybookTest({
              configDir,
              // The theme toolbar's global, so axe sees each theme's real colors
              initialGlobals: { theme },
              // The fixture story breaks a rule on purpose; it runs on its own below
              tags: { exclude: [FIXTURE_TAG] },
            }),
          ],
          test: { name: themeProject(theme), browser: browser() },
        })),
        // Only the fixture story, whose test fails if axe didn't report its
        // known problem: proof the checks still find problems
        {
          extends: true as const,
          plugins: [storybookTest({ configDir, tags: { include: [FIXTURE_TAG] } })],
          test: { name: FIXTURE_PROJECT, browser: browser() },
        },
      ],
    },
  }),
);
