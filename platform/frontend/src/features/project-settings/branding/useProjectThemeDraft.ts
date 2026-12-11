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

import { useReducer } from "react";
import { useLeaveGuard } from "@/lib/useLeaveGuard";
import { useTheme } from "@/lib/useTheme";
import { contrastFailureMessage, contrastFailures, themeContrastPairs } from "./contrast";
import { saveProjectTheme, savedProjectTheme } from "./projectThemeSession";
import { changedThemeFields, THEME_MODES, themeDraftReducer, type ThemeDraftState } from "./themeDraft";
import { PLACEHOLDER_ORG_THEME, PLACEHOLDER_PRESET_COLORS } from "./themePlaceholders";
import type { ThemeColors, ThemeMode } from "./themeTypes";

function initialState(mode: ThemeMode): ThemeDraftState {
  const saved = savedProjectTheme();
  return { saved, draft: saved, mode };
}

/**
 * The edit state of Project settings' Theme card (themeDraft.ts has the
 * rules), plus what's worked out from it: the save bar's entries and the
 * contrast check's messages. Both sets are checked, the one on screen first,
 * and Save does nothing while anything fails. While anything is unsaved,
 * leaving the page asks first.
 *
 * The card opens on the set the person is looking at (their own System,
 * Light or Dark choice) and never changes that choice: Dark | Light here
 * only picks which set to edit.
 */
export function useProjectThemeDraft() {
  const [appTheme] = useTheme();
  const [state, dispatch] = useReducer(themeDraftReducer, appTheme, initialState);
  const { draft, mode } = state;

  const changedFields = changedThemeFields(state);
  useLeaveGuard(changedFields.length > 0);

  // The set on screen first, then the other, which says which set it's in
  const ordered = [mode, ...THEME_MODES.filter((other) => other !== mode)];
  const contrastProblems = ordered.flatMap((set) =>
    contrastFailures(themeContrastPairs(draft.colors[set])).map((failure) =>
      contrastFailureMessage(failure, set === mode ? undefined : set),
    ),
  );

  return {
    preset: draft.preset,
    mode,
    colors: draft.colors[mode],
    linked: draft.linked[mode],
    changedFields,
    contrastProblems,
    onPresetChange: (preset: string) =>
      dispatch({ type: "preset", preset, colors: PLACEHOLDER_PRESET_COLORS[preset] }),
    onModeChange: (next: ThemeMode) => dispatch({ type: "mode", mode: next }),
    onColorChange: (key: keyof ThemeColors, value: string) => dispatch({ type: "color", key, value }),
    onLinkedChange: (linked: boolean) => dispatch({ type: "linked", linked }),
    onUseOrgTheme: () => dispatch({ type: "preset", preset: "org", colors: PLACEHOLDER_ORG_THEME }),
    onDiscard: () => dispatch({ type: "discard" }),
    onSave: () => {
      if (contrastProblems.length > 0) return;
      saveProjectTheme(draft);
      dispatch({ type: "saved" });
    },
  };
}
