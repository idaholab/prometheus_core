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

/* Setup for the browser tests (*.browser.test.tsx), which run in Chromium: the
 * app's fonts and CSS, as main.tsx loads them, so a component looks as it does
 * in the app, with transitions off so a test reads the end state at once; the
 * jest-dom matchers; and, after each test, an unmount and a clean slate:
 * session state, and the branding stored in IndexedDB. */
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@/index.css";
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { closeBrandingStorage, replaceStoredBranding } from "@/lib/brandingStorage";
import { resetSessionState } from "@/lib/sessionState";

const noMotion = document.createElement("style");
noMotion.textContent = "*, *::before, *::after { transition: none !important; animation: none !important; }";
document.head.append(noMotion);

afterEach(async () => {
  cleanup();
  // Placeholder saves kept for the session, so no test leaks into the next
  resetSessionState();
  // And the branding a test saved in this browser (lib/brandingStorage),
  // once its writes land, opened afresh in case a test made opening fail
  await closeBrandingStorage();
  await replaceStoredBranding({});
  document.documentElement.removeAttribute("data-theme");
});
