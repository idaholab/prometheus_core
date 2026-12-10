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

/* The IFC viewer's visibility panel in a real browser, with the app's CSS:
 * the color of a pipe run's tri-state eye. The icon is the only thing that
 * says whether a run is all, partly or not shown, so it uses the -text colors
 * that read in both themes. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { setTheme, THEMES, token } from "@/test/browserColors";
import ViewerOverlayPanels from "./ViewerOverlayPanels.tsx";

const noop = () => {};
const run = (key: string, label: string) => ({
  key,
  label,
  members: [
    { key: `${key}-a`, label: "Segment A" },
    { key: `${key}-b`, label: "Segment B" },
  ],
});

// The eye sits inside the run's toggle button, named by the run's label
const eye = (name: string) => screen.getByRole("button", { name }).querySelector("svg")!;

for (const theme of THEMES) {
  // Behavior: a run with every segment shown has a primary eye, one with
  // some shown has a warning dash, and one with none has a faded eye-off.
  test(`a pipe run's eye shows how much of it is visible (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <ViewerOverlayPanels
        elementItems={[]}
        elementVisibility={{}}
        onToggleElement={noop}
        pipes={{
          groups: [run("all", "Run 1"), run("some", "Run 2"), run("none", "Run 3")],
          memberVisibility: { "all-a": true, "all-b": true, "some-a": true },
          onToggleGroup: noop,
          onToggleMember: noop,
        }}
        onReset={noop}
        onTop={noop}
        onFront={noop}
        onSide={noop}
        panMode={false}
        onTogglePan={noop}
        projectionMode="Perspective"
        onToggleProjection={noop}
      />,
    );

    expect(getComputedStyle(eye("Run 1")).color).toBe(token("primary-text"));
    expect(getComputedStyle(eye("Run 2")).color).toBe(token("warning-text"));
    expect(getComputedStyle(eye("Run 3")).color).toBe(token("base-content", 40));
  });
}
