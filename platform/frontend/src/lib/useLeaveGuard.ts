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
 * (beforeunload). The one leave guard settings tabs use (Org and Project
 * settings branding), so they all ask the same way.
 *
 * It wraps SaveBar's useUnsavedChangesGuard rather than repeating it. The
 * question comes from `confirmLeave` there, which is window.confirm until the
 * shared ConfirmDialog (PPLT-579) replaces it, so callers render no prompt of
 * their own for now and nothing is returned.
 */
export function useLeaveGuard(when: boolean): void {
  useUnsavedChangesGuard(when);
}
