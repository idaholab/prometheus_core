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

/* SectionLabel is a real heading, so it shows in the page outline that screen
 * reader users navigate by. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { SectionLabel } from "./SectionLabel.tsx";

// Behavior: a section label is a level-2 heading unless the caller picks
// another level, named by the text as written (the uppercase is only CSS, so
// screen readers read words, not letters).
test("is a level-2 heading by default, named by its text", () => {
  render(<SectionLabel>Connected data sources</SectionLabel>);
  expect(screen.getByRole("heading", { level: 2, name: "Connected data sources" })).toBeInTheDocument();
});

test.each([
  ["h3", 3],
  ["h4", 4],
] as const)("as=%s makes a level-%i heading, in either variant", (as, level) => {
  render(
    <>
      <SectionLabel as={as}>Skill library</SectionLabel>
      <SectionLabel as={as} variant="panel">
        Templates
      </SectionLabel>
    </>,
  );
  expect(screen.getByRole("heading", { level, name: "Skill library" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level, name: "Templates" })).toBeInTheDocument();
});
