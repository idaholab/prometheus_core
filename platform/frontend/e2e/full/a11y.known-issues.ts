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

/* The serious and critical accessibility violations the main screens have
 * today, each with the backlog item that fixes it. a11y.spec.ts lets these
 * through and fails on any other. It also fails when one of them is fixed,
 * until its entry comes out of this list, so the problem can't come back
 * unnoticed. How the scans are judged: src/test/a11yScan.ts.
 *
 * Recorded on 2026-12-14, on devel with PPLT-602 (tone text colors) and
 * PPLT-607 (gray text levels) merged; label-content-name-mismatch added on
 * 2026-12-15, after PPLT-484 (small-screen layout) merged.
 *
 * Add an entry only for a problem that's already there and has its own
 * backlog item. A problem a change brings in is fixed in that change. */
import type { KnownIssue } from "../../src/test/a11yScan";

export const KNOWN_ISSUES: readonly KnownIssue[] = [
  {
    rule: "select-name",
    // The settings drawer is in the shell, so every screen has it
    screens: "all",
    themes: ["light", "dark"],
    elements: 2,
    ticket: "PPLT-TBD",
    note:
      "The settings drawer's Model and Approval Type selects (src/features/shell/SettingsPanel.tsx) " +
      "have a <label> beside them that isn't tied to them, so they have no name. The drawer is " +
      "still in the page when closed (w-0 in src/layouts/LayoutApp.tsx), so axe sees them on every " +
      "screen, and Tab reaches them and the drawer's other controls while they're out of sight.",
  },
  {
    rule: "label-content-name-mismatch",
    // The account menu is in the header, so every screen has it
    screens: "all",
    themes: ["light", "dark"],
    elements: 1,
    ticket: "PPLT-TBD",
    note:
      "The header's account button (src/features/shell/Header.tsx) is named " +
      '"Account: <user>" by its aria-label, which leaves out the initials, name and role it shows, ' +
      "so a speech-control user can't say what they see (WCAG 2.5.3). Came in with PPLT-484's " +
      "small-screen header. Starting the name with the visible text, or dropping the aria-label " +
      "where the name shows, would fix it.",
  },
  {
    rule: "scrollable-region-focusable",
    screens: ["Approval Queue"],
    themes: ["light", "dark"],
    elements: 1,
    ticket: "PPLT-TBD",
    note:
      "The checkpoint list's column (src/features/approval-queue/LayoutApprovalQueue.tsx) scrolls " +
      "but nothing in it takes focus, so a keyboard user can't scroll it.",
  },
  {
    rule: "color-contrast",
    screens: ["Home"],
    themes: ["light", "dark"],
    elements: 1,
    ticket: "PPLT-TBD",
    note:
      "The status panel's tab that isn't selected (src/features/dashboard/StatusPanel.tsx) is " +
      "DaisyUI's dimmed tab text: 3.89:1 in light and 4.45:1 in dark, under the 4.5:1 that " +
      "12px text needs.",
  },
];
