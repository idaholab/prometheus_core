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

// Runs after the story tests (`npm run test:storybook`). Fails when the
// fixture story's known accessibility problem wasn't found, which means axe or
// the a11y addon isn't running (src/test/A11yFixture.stories.tsx). The story
// reporter writes the result; a run that skipped the fixture, such as one
// story file run on its own, writes none and passes. `--clear`, run before the
// tests, removes the last run's result so it can't be read twice.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Beside the frontend folder's other results, whatever folder this runs from
const RESULT = fileURLToPath(new URL("../test-results/a11y-fixture.txt", import.meta.url));

if (process.argv.includes("--clear")) {
  rmSync(RESULT, { force: true });
} else if (existsSync(RESULT) && readFileSync(RESULT, "utf8").trim() === "missed") {
  console.error(
    "\nThe accessibility checks didn't find the known problem in src/test/A11yFixture.stories.tsx," +
      "\na story that breaks it on purpose, so axe or the Storybook a11y addon isn't running.\n",
  );
  process.exit(1);
}
