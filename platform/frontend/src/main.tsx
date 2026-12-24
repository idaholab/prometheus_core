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

import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import ReactDOM from "react-dom/client";
import App from "./App";
import { renderRoot } from "./app/renderRoot";
import { restoreSavedBranding } from "./app/restoreBranding";
import { keepStartupLoader } from "./app/startupLoaderMarkup";
import { startThemeSync } from "./lib/useTheme";
import "./index.css";

// index.html applied the saved theme before paint; this keeps it following the
// OS setting and other tabs.
startThemeSync();

// The branding this browser last saved, before the first render, so the
// sidebar and the browser tab never show the placeholder first
await restoreSavedBranding();

const container = document.getElementById("root")!;
// The loader index.html painted, for the router to show until the first screen
keepStartupLoader(container);
const root = ReactDOM.createRoot(container);

// Dev-only review pages, opened with ?harness=<name>. The import() sits behind
// import.meta.env.DEV, so production builds drop it and the page with it.
const harness = import.meta.env.DEV ? new URLSearchParams(window.location.search).get("harness") : null;
if (harness === "builder-states") {
  const { BuilderStatesHarness } = await import("./dev/BuilderStatesHarness");
  renderRoot(root, <BuilderStatesHarness />);
} else {
  renderRoot(root, <App />);
}
