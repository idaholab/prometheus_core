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

/* Project Management's loading state, in a real browser with the app's CSS. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { LayoutProjectManagement } from "./LayoutProjectManagement";

for (const theme of THEMES) {
  // Behavior: while the team loads, the page says so in the subtle gray
  // level, which passes contrast in both themes.
  test(`loading shows a subtle-gray Loading team line (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <LayoutProjectManagement
        status="loading"
        members={[]}
        roles={[]}
        visibleMembers={[]}
        query=""
        onQueryChange={() => {}}
        role="ALL"
        onRoleChange={() => {}}
        noMatches={false}
      />,
    );
    expect(getComputedStyle(screen.getByText("Loading team...")).color).toBe(token("content-subtle"));
  });
}
