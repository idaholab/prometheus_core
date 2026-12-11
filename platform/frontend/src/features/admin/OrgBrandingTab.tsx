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
import {
  PLACEHOLDER_PREVIEW_JOB,
  PLACEHOLDER_PRESET_COLORS,
  useThemeDraft,
  type ThemeDraftSource,
} from "@/features/branding";
import { useLeaveGuard } from "@/lib/useLeaveGuard";
import { ORG_NAME_INPUT_ID, ORG_THEME_WARNING_ID, OrgBranding } from "./OrgBranding";
import { ORG_BRANDING_PLACEHOLDER } from "./orgBrandingPlaceholders";
import { saveOrgCustomTheme, savedOrgCustomTheme } from "./orgBrandingSession";
import { useOrgBrandingDraft } from "./useOrgBrandingDraft";

/** The org's Custom… colors: where the color editor reads and keeps them. */
const ORG_THEME_SOURCE: ThemeDraftSource = {
  load: savedOrgCustomTheme,
  save: saveOrgCustomTheme,
  presetColors: PLACEHOLDER_PRESET_COLORS,
};

/** What the save bar says after a Save turned away because a Custom… color fails contrast. */
export const ORG_THEME_SAVE_PROBLEM = "Fix the Default theme colors to save.";

/**
 * Org settings › Branding & customization with its controls working: edits
 * stay in a draft until Save, which keeps them for the session (no backend
 * yet). OrgBranding draws it. useOrgBrandingDraft holds the name, logo and
 * preset, and useThemeDraft the Custom… colors, in the same color editor
 * Project settings uses (Figma F′.4). This joins them into one save bar and
 * guards leaving once, as every settings tab does (useLeaveGuard).
 *
 * The Custom… colors count only while Custom… is the preset: picking
 * another preset leaves them out of the save bar and the save. Save is all
 * or nothing, as on Project branding. An empty name moves focus to the name.
 * A Custom… color that fails contrast moves focus to the editor's warning
 * and the save bar says why. Either way nothing is saved.
 */
export function OrgBrandingTab() {
  const { values, ...draft } = useOrgBrandingDraft();
  const {
    changedFields: themeFields,
    onDiscard: discardTheme,
    onSave: saveTheme,
    ...theme
  } = useThemeDraft(ORG_THEME_SOURCE);
  const custom = values.preset === "custom";
  // The editor's entries, named for this card: "Default theme (dark colors)"
  const colorFields = custom
    ? themeFields.map((field) => `Default ${field.charAt(0).toLowerCase()}${field.slice(1)}`)
    : [];
  const changedFields = [...draft.changedFields, ...colorFields];
  useLeaveGuard(changedFields.length > 0);

  const contrastFails = custom && theme.contrastProblems.length > 0;
  // Which field a turned-away Save sends focus to; a new object each time, so each Save moves it
  const [rejected, setRejected] = useState<{ target: string }>();
  useEffect(() => {
    if (rejected) document.getElementById(rejected.target)?.focus();
  }, [rejected]);
  // Fixing the colors ends that Save's contrast rejection, so a later failing
  // edit doesn't say why before anyone presses Save, as on Project branding
  if (rejected?.target === ORG_THEME_WARNING_ID && !contrastFails) setRejected(undefined);

  return (
    <OrgBranding
      content={{ ...ORG_BRANDING_PLACEHOLDER, ...values }}
      {...draft}
      changedFields={changedFields}
      theme={custom ? { ...theme, presets: [], previewJob: PLACEHOLDER_PREVIEW_JOB } : undefined}
      saveProblem={rejected?.target === ORG_THEME_WARNING_ID ? ORG_THEME_SAVE_PROBLEM : undefined}
      onDiscard={() => {
        draft.onDiscard();
        discardTheme();
        setRejected(undefined);
      }}
      onSave={() => {
        if (!values.name.trim()) {
          draft.onSave();
          setRejected({ target: ORG_NAME_INPUT_ID });
          return;
        }
        if (contrastFails) {
          setRejected({ target: ORG_THEME_WARNING_ID });
          return;
        }
        setRejected(undefined);
        draft.onSave();
        if (custom) saveTheme();
      }}
    />
  );
}
