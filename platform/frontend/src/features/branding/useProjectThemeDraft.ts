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

import { useMemo, useReducer } from "react";
import { useTheme } from "@/lib/useTheme";
import type { FixableColor } from "./appColorPairs";
import { problemMessage, themeProblems, type ThemeProblem } from "./themeCheck";
import { saveProjectTheme, savedProjectTheme } from "./projectThemeSession";
import { changedThemeFields, themeDraftReducer, type ThemeDraftState } from "./themeDraft";
import { PLACEHOLDER_ORG_THEME, PLACEHOLDER_PRESET_COLORS } from "./themePlaceholders";
import type { ProjectTheme, StatusTone, ThemeColors, ThemeMode } from "./themeTypes";

/** Where a theme comes from and goes to, and the colors its presets fill in. */
export interface ThemeDraftSource {
  /** The saved theme, read once when the editor opens. */
  load: () => ProjectTheme;
  /** Keeps a theme that passed the contrast check. */
  save: (theme: ProjectTheme) => void;
  /** The colors each preset fills in, by its value. A preset without colors (Custom) keeps the ones shown. */
  presetColors: Record<string, Record<ThemeMode, ThemeColors>>;
}

/**
 * The edit state of a theme in the color editor (themeDraft.ts has the
 * rules), plus what's worked out from it: the save bar's entries and the
 * contrast check's problems (themeCheck.ts), each with its message and a
 * suggested color. Every pair the app draws is checked in both sets, the one
 * on screen first, and Save does nothing while anything fails. There's no way
 * around that: the app must meet WCAG 2.1 AA. It doesn't guard leaving: the
 * tab that holds it guards once for all its drafts.
 *
 * The editor opens on the set the person is looking at (their own System,
 * Light or Dark choice) and never changes that choice: Dark | Light here
 * only picks which set to edit. Project settings' Theme card and Org
 * settings' Custom… default both use it, each with its own source.
 */
export function useThemeDraft({ load, save, presetColors }: ThemeDraftSource) {
  const [appTheme] = useTheme();
  const [state, dispatch] = useReducer(themeDraftReducer, appTheme, (mode: ThemeMode): ThemeDraftState => {
    const saved = load();
    return { saved, draft: saved, mode };
  });
  const { draft, mode } = state;

  const changedFields = changedThemeFields(state);

  // Every pair the app draws, in both sets, the one on screen first. Each
  // failing color searches for a suggestion, so this runs only when the
  // draft or the set on screen changes, not on every render.
  const problems = useMemo(() => themeProblems(draft, mode), [draft, mode]);
  const contrastProblems = useMemo(
    () => problems.map((problem) => problemMessage(problem, mode)),
    [problems, mode],
  );

  return {
    preset: draft.preset,
    mode,
    colors: draft.colors[mode],
    linked: draft.linked[mode],
    status: draft.status?.[mode] ?? {},
    changedFields,
    contrastProblems,
    problems,
    onPresetChange: (preset: string) => dispatch({ type: "preset", preset, colors: presetColors[preset] }),
    onModeChange: (next: ThemeMode) => dispatch({ type: "mode", mode: next }),
    onColorChange: (key: keyof ThemeColors, value: string) => dispatch({ type: "color", key, value }),
    onLinkedChange: (linked: boolean) => dispatch({ type: "linked", linked }),
    onStatusLockChange: (tone: StatusTone, locked: boolean) =>
      dispatch(locked ? { type: "lock", tone } : { type: "unlock", tone }),
    onStatusChange: (tone: StatusTone, value: string) => dispatch({ type: "status", tone, value }),
    /** Applies a problem's suggested color, in the set it's for. */
    onApplySuggestion: (problem: ThemeProblem) =>
      problem.suggestion &&
      dispatch({
        type: "suggestion",
        mode: problem.mode,
        color: problem.color as FixableColor,
        value: problem.suggestion,
      }),
    /** Picks a preset with the given colors, for a shortcut such as "Use the org theme". */
    onPickPreset: (preset: string, colors: Record<ThemeMode, ThemeColors>) =>
      dispatch({ type: "preset", preset, colors }),
    onResetToPreset: () => dispatch({ type: "reset" }),
    onDiscard: () => dispatch({ type: "discard" }),
    onSave: () => {
      if (contrastProblems.length > 0) return;
      save(draft);
      dispatch({ type: "saved" });
    },
  };
}

const PROJECT_SOURCE: ThemeDraftSource = {
  load: savedProjectTheme,
  save: saveProjectTheme,
  presetColors: PLACEHOLDER_PRESET_COLORS,
};

/**
 * Project settings' Theme card: useThemeDraft over the project's saved theme,
 * plus "Use the org theme", the Org theme preset with the org's colors.
 */
export function useProjectThemeDraft() {
  const { onPickPreset, ...draft } = useThemeDraft(PROJECT_SOURCE);
  return { ...draft, onUseOrgTheme: () => onPickPreset("org", PLACEHOLDER_ORG_THEME) };
}
