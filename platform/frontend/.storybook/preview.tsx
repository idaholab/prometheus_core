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
import { createMemoryRouter, RouterProvider } from "react-router";

/** Each story in its own memory router, so navTo clicks stay in the story. */
const withRouter: Decorator = (Story) => {
  const router = createMemoryRouter([{ path: "*", element: <Story /> }]);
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
    // The theme sets the page color, so the backgrounds tool would only fight it
    backgrounds: { disable: true },
    controls: { expanded: true },
  },
};

export default preview;
