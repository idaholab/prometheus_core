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
 * jest-dom matchers; and an unmount after each test. */
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@/index.css";
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { resetSessionState } from "@/lib/sessionState";

const noMotion = document.createElement("style");
noMotion.textContent = "*, *::before, *::after { transition: none !important; animation: none !important; }";
document.head.append(noMotion);

afterEach(() => {
  cleanup();
  // Placeholder saves kept for the session, so no test leaks into the next
  resetSessionState();
  document.documentElement.removeAttribute("data-theme");
});
