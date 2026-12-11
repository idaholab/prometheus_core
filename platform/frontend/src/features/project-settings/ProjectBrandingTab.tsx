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

import { useLeaveGuard } from "@/lib/useLeaveGuard";
import { BrandingTab } from "./BrandingTab";
import { PLACEHOLDER_PREVIEW_JOB, PLACEHOLDER_THEME_PRESETS } from "./branding/themePlaceholders";
import { useProjectThemeDraft } from "./branding/useProjectThemeDraft";
import { useProjectBrandingDraft } from "./useProjectBrandingDraft";

/**
 * Project settings › Branding & customization with its controls working:
 * edits stay in a draft until Save (no backend yet). BrandingTab draws it.
 * The Name and Logo cards' draft is useProjectBrandingDraft's and the Theme
 * card's is useProjectThemeDraft's. This joins them into the tab's one save
 * bar and one leave guard: React Router allows one blocker per page, so
 * each hook guarding on its own would switch the other off.
 *
 * Save is all or nothing. If the name or short name is wrong, their errors
 * show; if a theme color fails contrast, its warning is already on the card.
 * Either way neither draft is saved, so the bar never half-clears.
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

  return (
    <BrandingTab
      {...name}
      theme={{ ...theme, presets: PLACEHOLDER_THEME_PRESETS, previewJob: PLACEHOLDER_PREVIEW_JOB }}
      changedFields={changedFields}
      onDiscard={() => {
        name.onDiscard();
        discardTheme();
      }}
      onSave={() => {
        if (!name.valid || theme.contrastProblems.length > 0) {
          // Shows the name errors, if any, without saving
          if (!name.valid) name.onSave();
          return;
        }
        name.onSave();
        saveTheme();
      }}
    />
  );
}
