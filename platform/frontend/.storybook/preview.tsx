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

/* What every story renders inside: the app's fonts and CSS, its two DaisyUI
 * themes on <html data-theme> (as useTheme sets them), and a memory router so
 * components that link (Button's navTo) work. */
import "@fontsource-variable/geist";
import "@fontsource-variable/roboto";
import "@/index.css";
import "./preview.css";
import { withThemeByDataAttribute } from "@storybook/addon-themes";
import type { Decorator, Preview } from "@storybook/react-vite";
import { createMemoryRouter, RouterProvider, useRouteError } from "react-router";

/** Each story in its own memory router, so navTo clicks stay in the story.
 * Its ErrorBoundary throws the error the route caught, so a story that crashes
 * fails its test; without it, React Router's own error page would catch the
 * crash and the story test would pass. */
const withRouter: Decorator = (Story) => {
  const router = createMemoryRouter([
    {
      path: "*",
      element: <Story />,
      ErrorBoundary: () => {
        throw useRouteError();
      },
    },
  ]);
  return <RouterProvider router={router} />;
};

const preview: Preview = {
  decorators: [
    withRouter,
    withThemeByDataAttribute({
      themes: { light: "light", dark: "dark" },
      defaultTheme: "dark",
      attributeName: "data-theme",
    }),
  ],
  parameters: {
    // "Start here" comes first in the sidebar, then the tokens, then the components
    options: { storySort: { order: ["Start here", ["Welcome", "Updates"], "Design tokens", "UI"] } },
    // The theme sets the page color, so the backgrounds tool would only fight it
    backgrounds: { disable: true },
    controls: { expanded: true },
    a11y: {
      // WCAG 2.1 AA (and the A rules under it), the level the platform must meet
      options: { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } },
      // Violations are warnings by default and don't fail a test. A story opts
      // into failing with test: "error" once it's clean, and a problem in it
      // then blocks the merge. See the README's "Accessibility checks"
      test: "todo",
    },
  },
};

export default preview;
