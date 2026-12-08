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
import appConfig from "./vite.config";

const THEMES = ["light", "dark"] as const;

export default mergeConfig(
  // The app's plugins and aliases; its own test projects are replaced below
  { ...appConfig, test: undefined },
  defineConfig({
    test: {
      // "todo" stories pass, so a11yWarnings lists their known violations after the run
      reporters: ["default", "./src/test/a11yWarnings.ts"],
      projects: THEMES.map((theme) => ({
        extends: true as const,
        plugins: [
          storybookTest({
            configDir: path.join(import.meta.dirname, ".storybook"),
            // The theme toolbar's global, so axe sees each theme's real colors
            initialGlobals: { theme },
          }),
        ],
        test: {
          name: `storybook-${theme}`,
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: "chromium" as const }],
          },
        },
      })),
    },
  }),
);
