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

import { useUnsavedChangesGuard } from "@/components/ui/SaveBar";

/**
 * Asks before the user leaves a page while `when` is true: a link, Back or a
 * tab change to another path waits for the answer (React Router's
 * useBlocker), and a reload or closing the tab gets the browser's own prompt
 * (beforeunload). The one entry point every settings tab uses, so they all
 * ask the same way. Call it once per page, in the component that holds the
 * drafts: React Router allows one blocker per page, so a second call switches
 * the first off.
 *
 * It wraps SaveBar's useUnsavedChangesGuard rather than repeating it. The
 * question comes from `confirmLeave` there, which is window.confirm for now,
 * so nothing is returned. The shared ConfirmDialog (PPLT-579) plugs in here:
 * this hook will return what the page renders for the dialog, so pages keep
 * one call and don't change how they guard.
 */
export function useLeaveGuard(when: boolean): void {
  useUnsavedChangesGuard(when);
}
