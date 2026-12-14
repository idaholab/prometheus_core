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

/* Data Management's loading state, in a real browser with the app's CSS. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { LayoutDataManagement } from "./LayoutDataManagement";

for (const theme of THEMES) {
  // Behavior: while the sources load, the page says so in the subtle gray
  // level, which passes contrast in both themes.
  test(`loading shows a subtle-gray Loading line (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <LayoutDataManagement
        status="loading"
        sources={[]}
        storage={{ used_bytes: 0, total_bytes: 0 }}
        artifacts={[]}
        artifactType="ALL"
        onArtifactTypeChange={() => {}}
        noMatchingArtifacts={false}
        onToggleSource={() => {}}
      />,
    );
    expect(getComputedStyle(screen.getByText("Loading...")).color).toBe(token("content-subtle"));
  });
}
