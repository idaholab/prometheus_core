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

/* A story that breaks an accessibility rule on purpose, to prove the checks
 * still find problems (PPLT-510). Without it, an empty warnings list can't
 * tell "every story is clean" from "axe isn't running". It's hidden from the
 * Storybook sidebar (!dev), left out of the theme runs, and run alone in the
 * storybook-fixture project. scripts/check-a11y-fixture.mjs fails the run if
 * axe didn't report the problem (FIXTURE_RULE in storyProjects.ts), from the
 * result a11yWarnings.ts records. */
import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = {
  title: "Test fixtures/Accessibility",
  // Storybook reads tags without running the file, so they must be literals;
  // storyProjects.test.ts checks this one matches FIXTURE_TAG
  tags: ["!dev", "!autodocs", "a11y-fixture"],
} satisfies Meta;

export default meta;

export const KnownViolation: StoryObj = {
  // An icon-only button with no accessible name: axe's button-name rule
  render: () => (
    <button type="button" className="btn">
      <svg width="12" height="12" aria-hidden="true" />
    </button>
  ),
};
