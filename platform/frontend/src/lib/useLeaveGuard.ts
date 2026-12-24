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

import { useEffect } from "react";
import { confirmLeave, useUnsavedChangesGuard } from "@/components/ui/SaveBar";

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

/** What the project switcher asks while a draft of the picked project's settings is unsaved. */
export const SWITCH_PROJECT_MESSAGE = "You have unsaved changes. Switch projects and lose them?";

// The mounted drafts that belong to the picked project and are unsaved
const unsavedProjectDrafts = new Set<symbol>();

/**
 * Marks a draft that belongs to the picked project, such as Project settings'
 * Branding tab, as unsaved while `when` is true, so switching projects asks
 * first (confirmProjectSwitch). Switching doesn't navigate, so useLeaveGuard
 * can't catch it. Org settings don't call it: the org's fields are shared by
 * every project, so a switch leaves their draft correct.
 */
export function useProjectSwitchGuard(when: boolean): void {
  useEffect(() => {
    if (!when) return;
    const id = Symbol("project draft");
    unsavedProjectDrafts.add(id);
    return () => {
      unsavedProjectDrafts.delete(id);
    };
  }, [when]);
}

/** Resolves true when the project can be switched: nothing is unsaved, or the person agrees to lose it. */
export function confirmProjectSwitch(): Promise<boolean> {
  return unsavedProjectDrafts.size === 0 ? Promise.resolve(true) : confirmLeave(SWITCH_PROJECT_MESSAGE);
}
