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

/* A viewer that crashes, in a real browser with the app's CSS. */
import { render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { ElementList } from "./ElementRenderer";

// A plan whose steps aren't a list makes the plan viewer throw while rendering
const BROKEN_PLAN = { type: "custom", name: "PlanViewer", props: { plan: { steps: 3 } } };

afterEach(() => vi.restoreAllMocks());

for (const theme of THEMES) {
  // Behavior: a crashed viewer is replaced by a notice on the error tint, in error-text.
  test(`a crashed viewer shows its notice on the error tint (${theme} theme)`, () => {
    setTheme(theme);
    // React logs the caught error; keep the run's output clean
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<ElementList elements={[BROKEN_PLAN]} />);
    const notice = getComputedStyle(screen.getByText("Viewer crashed.").parentElement!);

    expect(notice.backgroundColor).toBe(token("tint-error"));
    expect(notice.color).toBe(token("error-text"));
  });
}
