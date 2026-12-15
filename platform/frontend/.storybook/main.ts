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

/* Storybook for the shared components (PPLT-506). The React/Vite framework
 * builds stories with the app's own vite.config.ts, so the Tailwind and DaisyUI
 * plugins, the `@/` alias and the node polyfills are the app's. Stories sit
 * beside their component as *.stories.tsx. */
import type { StorybookConfig } from "@storybook/react-vite";
import { updateDatesPlugin } from "./updateDates.ts";

const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  stories: ["../src/**/*.stories.@(ts|tsx)"],
  // The app's public/ folder, so stories can show /logo_light.png and the like
  staticDirs: ["../public"],
  // The sidebar's order: "Start here" first, then the tokens, then the components
  storySorts: [{ order: ["Start here", ["Welcome", "Updates"], "Design tokens", "UI"] }],
  addons: [
    "@storybook/addon-themes",
    // Runs axe on the story being viewed (the Accessibility tab) and in the
    // story tests (`npm run test:storybook`, PPLT-510)
    "@storybook/addon-a11y",
    // Runs every story as a Vitest test in Chromium, from the toolbar or the CLI
    "@storybook/addon-vitest",
  ],
  // Vite pre-bundles the dependencies it finds when it starts. One it finds
  // later makes it bundle again and reload the page, and in the story tests
  // (`npm run test:storybook`) that reload makes the stories loading at that
  // moment fail ("Failed to import test file", "iframe did not become ready").
  // The packages below aren't imported by any story, but a story that asks for
  // a missing file (an image that fails on purpose) gets the app's index.html
  // back, and that pulls in src/main.tsx and the whole app (PPLT-630). Listing
  // them here bundles them up front. When a run logs "optimized dependencies
  // changed. reloading", add the packages from the "dependencies optimized:"
  // line just above it. Storybook and its Vitest plugin both apply viteFinal.
  // The app's own list is optimizeDeps.include in vite.config.ts. It's kept
  // below, and a package in both lists is bundled once.
  //
  // updateDatesPlugin dates the Updates page's entries from git (updateDates.ts).
  viteFinal: (viteConfig) => ({
    ...viteConfig,
    plugins: [...(viteConfig.plugins ?? []), updateDatesPlugin()],
    optimizeDeps: {
      ...viteConfig.optimizeDeps,
      include: [
        ...(viteConfig.optimizeDeps?.include ?? []),
        "@reduxjs/toolkit",
        "@reduxjs/toolkit/query/react",
        "@tanstack/react-table",
        "@xyflow/react",
        "react-markdown",
        "react-redux",
        "remark-gfm",
      ],
    },
  }),
  core: {
    // Sends nothing to Storybook's servers (usage data, crash reports)
    disableTelemetry: true,
    // No "Storybook 11 / what's new" pop-ups over the stories
    disableWhatsNewNotifications: true,
  },
  features: {
    // Storybook's own "Get started" checklist, about setting Storybook up;
    // it's already set up here, so it's only clutter in the sidebar
    sidebarOnboardingChecklist: false,
  },
};

export default config;
