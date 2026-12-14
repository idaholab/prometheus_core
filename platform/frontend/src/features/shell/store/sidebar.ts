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

/* The docked sidebar's expanded/collapsed choice, from lg up. Saved in
 * localStorage so it survives a reload; below lg the nav is a drawer that
 * always starts closed, and nothing about it is saved. */
import { useState } from "react";

export const SIDEBAR_STORAGE_KEY = "prometheus-sidebar-open";

/** The saved choice; expanded when nothing is saved or storage is blocked. */
export function readSidebarOpen(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

/** Whether the docked sidebar is expanded, and a setter that saves the choice. */
export function useSidebarOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(readSidebarOpen);
  const save = (next: boolean) => {
    setOpen(next);
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
    } catch {
      // Storage blocked or full: the choice lasts until the page is closed.
    }
  };
  return [open, save];
}
