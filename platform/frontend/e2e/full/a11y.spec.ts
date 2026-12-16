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

/* Feature: every main screen meets WCAG 2.1 AA, as far as axe can tell.
 *
 * Each main screen (screens.ts) is scanned with axe in a real browser, once in
 * each theme, as the signed-in user sees it: the whole page, shell included.
 * This is what the Storybook checks can't do: they see one component at a time,
 * so they miss how a screen fits together, such as a closed drawer still in the
 * page or two landmarks with the same name. The rules, disabled rules and
 * themes come from src/test/a11yConfig.ts, the same as the Storybook checks.
 *
 * A serious or critical violation fails its test unless a11y.known-issues.ts
 * lists it, and a listed one that's gone fails too, until it's taken off the
 * list (src/test/a11yScan.ts). Moderate and minor ones are attached to the
 * report, not failed on.
 *
 * Why end-to-end: contrast depends on the real CSS, fonts and theme, and the
 * screens need real data from the backend to show their content.
 *
 * Every test starts signed in as the e2e admin (global-setup.ts). */
import AxeBuilder from "@axe-core/playwright";
import { A11Y_THEMES, AXE_RUN_OPTIONS } from "../../src/test/a11yConfig";
import { checkKnownIssues, judgeScan } from "../../src/test/a11yScan";
import { KNOWN_ISSUES } from "./a11y.known-issues";
import { expect, test } from "./fixtures";
import { expectScreen, SCREENS } from "./screens";

/**
 * Behavior: the known-issues list is one the scans can trust.
 * - Given the known-issues list,
 * - then every entry names a backlog item, a screen that exists and at least
 *   one theme and one element,
 * - and no rule is listed twice for the same screen and theme.
 */
test("every known accessibility issue has a backlog item and a real screen", () => {
  expect(
    checkKnownIssues(
      KNOWN_ISSUES,
      SCREENS.map((screen) => screen.link),
    ),
  ).toEqual([]);
});

for (const theme of A11Y_THEMES) {
  for (const screen of SCREENS) {
    /**
     * Behavior: a main screen has no accessibility problem axe can find,
     * other than the known ones.
     * - Given a signed-in admin with their system set to the theme,
     * - when they open the screen and its content has loaded,
     * - then axe finds no serious or critical WCAG 2.1 AA violation on the
     *   page that the known issues don't list,
     * - and every known issue for the screen and theme is still there, with
     *   as many elements as listed.
     */
    test(`the ${screen.link} screen passes an accessibility scan in the ${theme} theme`, async ({
      page,
    }, testInfo) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(screen.path);
      await expectScreen(page, screen);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

      const results = await new AxeBuilder({ page }).options(AXE_RUN_OPTIONS).analyze();

      // Moderate and minor ones, and the known ones, are in the report to read
      await testInfo.attach("axe-violations.json", {
        body: JSON.stringify(results.violations, null, 2),
        contentType: "application/json",
      });
      const found = results.violations.map((violation) => ({
        rule: violation.id,
        impact: violation.impact,
        targets: violation.nodes.map((node) => node.target.join(" ")),
      }));
      expect(judgeScan(found, KNOWN_ISSUES, screen.link, theme)).toEqual([]);
    });
  }
}
