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
