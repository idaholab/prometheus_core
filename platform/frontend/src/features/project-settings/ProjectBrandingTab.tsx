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

import { useEffect, useState } from "react";
import { useLeaveGuard, useProjectSwitchGuard } from "@/lib/useLeaveGuard";
import {
  PLACEHOLDER_PREVIEW_JOB,
  PLACEHOLDER_THEME_PRESETS,
  THEME_CONTRAST_WARNING_ID,
  useProjectThemeDraft,
} from "@/features/branding";
import { BrandingTab } from "./BrandingTab";
import { useProjectBrandingDraft } from "./useProjectBrandingDraft";

/** What the save bar says after a Save turned away because a theme color fails contrast. */
export const THEME_SAVE_PROBLEM = "Fix the Theme colors to save.";

/**
 * Project settings › Branding & customization with its controls working:
 * edits stay in a draft until Save (no backend yet). BrandingTab draws it.
 * The Name and Logo cards' draft is useProjectBrandingDraft's and the Theme
 * card's is useProjectThemeDraft's. This joins them into the tab's one save
 * bar and one leave guard: React Router allows one blocker per page, so
 * each hook guarding on its own would switch the other off.
 *
 * Save is all or nothing. If the name or short name is wrong, their errors
 * show and focus moves to the first one. If only a theme color fails
 * contrast, focus moves to the Theme card's warning, which can be off
 * screen, and the save bar says to fix the Theme colors. Either way neither
 * draft is saved, so the bar never half-clears.
 */
export function ProjectBrandingTab() {
  const name = useProjectBrandingDraft();
  const {
    changedFields: themeFields,
    onDiscard: discardTheme,
    onSave: saveTheme,
    ...theme
  } = useProjectThemeDraft();
  const changedFields = [...name.changedFields, ...themeFields];
  useLeaveGuard(changedFields.length > 0);
  useProjectSwitchGuard(changedFields.length > 0);

  const contrastFails = theme.problems.length > 0;
  // Set by a Save turned away on contrast; a new object each time, so each one moves focus
  const [contrastRejected, setContrastRejected] = useState<object>();
  useEffect(() => {
    if (contrastRejected) document.getElementById(THEME_CONTRAST_WARNING_ID)?.focus();
  }, [contrastRejected]);
  // Fixing the colors ends that Save's rejection, so a later failing edit
  // doesn't say "Fix the Theme colors to save." before anyone presses Save
  if (contrastRejected && !contrastFails) setContrastRejected(undefined);

  return (
    <BrandingTab
      {...name}
      theme={{ ...theme, presets: PLACEHOLDER_THEME_PRESETS, previewJob: PLACEHOLDER_PREVIEW_JOB }}
      changedFields={changedFields}
      saveProblem={contrastRejected ? THEME_SAVE_PROBLEM : undefined}
      onDiscard={() => {
        name.onDiscard();
        discardTheme();
        setContrastRejected(undefined);
      }}
      onSave={() => {
        if (!name.valid || contrastFails) {
          // Shows the name errors, if any, and moves focus to the first, without saving
          if (!name.valid) name.onSave();
          else setContrastRejected({});
          return;
        }
        setContrastRejected(undefined);
        name.onSave();
        saveTheme();
      }}
    />
  );
}
