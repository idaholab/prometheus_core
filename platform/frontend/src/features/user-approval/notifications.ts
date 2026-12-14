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

/* Browser-notification permission. Firefox and Safari show the prompt only from a
 * user gesture, so it is asked from the first Accept or Decline click (on a card or a
 * toast), never from an effect or on page load. */

let asked = false;

/** Ask once per page load, if the user hasn't decided yet. Call it synchronously from
 * a click handler, before any `await`, so the click still counts as the gesture. */
export function askNotificationPermission(): void {
  if (asked || typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "default") return;
  asked = true;
  Notification.requestPermission().catch(() => {
    /* the prompt was blocked or dismissed; toasts still work */
  });
}

/** For tests: forget that permission was asked. */
export function resetNotificationPermissionAsk(): void {
  asked = false;
}
