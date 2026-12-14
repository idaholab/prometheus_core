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

/* How the leave-page guard asks before it drops unsaved changes. It's one
 * function so the shared ConfirmDialog (PPLT-579) can replace window.confirm
 * here, without touching the guard or any page that uses it. */

/** The question the guard asks, unless a page passes its own. */
export const LEAVE_MESSAGE = "You have unsaved changes. Leave this page and lose them?";

/** Asks whether to leave and lose the unsaved changes; resolves true to leave. */
export function confirmLeave(message: string): Promise<boolean> {
  return Promise.resolve(window.confirm(message));
}
