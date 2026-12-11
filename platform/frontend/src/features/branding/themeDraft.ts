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

/* The Theme card's edit state as a pure reducer, so every rule is unit
 * tested apart from React: the saved theme, the draft being edited, and
 * which set (Dark or Light) is on screen. useProjectThemeDraft wraps it.
 *
 * - A preset fills every color of both sets, exactly as the preset defines
 *   them. Custom keeps the colors shown.
 * - Editing a color that changes it switches the preset to Custom.
 * - Each set keeps its own colors and its own Linked switch, so switching
 *   between Dark and Light keeps unsaved edits in both.
 * - With Linked on, a new Page works out Panels and Lines (linkedBase.ts),
 *   and turning Linked on works them out from the Page shown. Panels and
 *   Lines can't be set while it's on. Colors that came in some other way (a
 *   preset, the saved theme) are kept as they are until Page changes.
 * - "Use the org theme" is the Org theme preset: the org's colors, exactly.
 * - "Reset to preset" puts back the colors of the last preset picked, or the
 *   saved theme's colors and Linked switches when none was picked yet, so a
 *   failing edit always has a way back to colors that pass. */
import { followsLinkedRule, withLinkedBase } from "./linkedBase";
import type { ProjectTheme, ThemeColors, ThemeMode } from "./themeTypes";

export const THEME_MODES: readonly ThemeMode[] = ["dark", "light"];

export interface ThemeDraftState {
  saved: ProjectTheme;
  draft: ProjectTheme;
  /** The set shown and edited. */
  mode: ThemeMode;
  /** The last preset picked, with its colors: what "Reset to preset" goes back to. */
  base?: { preset: string; colors: Record<ThemeMode, ThemeColors> };
}

export type ThemeDraftAction =
  | { type: "preset"; preset: string; colors?: Record<ThemeMode, ThemeColors> }
  | { type: "mode"; mode: ThemeMode }
  | { type: "color"; key: keyof ThemeColors; value: string }
  | { type: "linked"; linked: boolean }
  | { type: "reset" }
  | { type: "discard" }
  | { type: "saved" };

/** The draft with one set's colors replaced. */
function withColors(draft: ProjectTheme, mode: ThemeMode, colors: ThemeColors): ProjectTheme {
  return { ...draft, colors: { ...draft.colors, [mode]: colors } };
}

export function themeDraftReducer(state: ThemeDraftState, action: ThemeDraftAction): ThemeDraftState {
  const { draft, mode } = state;
  const colors = draft.colors[mode];
  const linked = draft.linked[mode];

  switch (action.type) {
    case "preset":
      // A preset without colors (Custom) keeps the ones shown
      return {
        ...state,
        draft: { ...draft, preset: action.preset, colors: action.colors ?? draft.colors },
        base: action.colors ? { preset: action.preset, colors: action.colors } : state.base,
      };
    case "reset":
      return {
        ...state,
        draft: state.base
          ? { ...draft, preset: state.base.preset, colors: state.base.colors }
          : { ...draft, preset: state.saved.preset, colors: state.saved.colors, linked: state.saved.linked },
      };
    case "mode":
      return { ...state, mode: action.mode };
    case "color": {
      const { key, value } = action;
      // Locked while Linked is on; the tiles are disabled, so this is a guard
      if (linked && (key === "panels" || key === "lines")) return state;
      if (colors[key] === value) return state;
      const next = { ...colors, [key]: value };
      const updated = withColors(draft, mode, key === "page" && linked ? withLinkedBase(next, mode) : next);
      return { ...state, draft: { ...updated, preset: "custom" } };
    }
    case "linked": {
      const updated = action.linked ? withColors(draft, mode, withLinkedBase(colors, mode)) : draft;
      const preset = followsLinkedRule(colors, mode) || !action.linked ? draft.preset : "custom";
      return {
        ...state,
        draft: { ...updated, preset, linked: { ...draft.linked, [mode]: action.linked } },
      };
    }
    case "discard":
      return { ...state, draft: state.saved };
    case "saved":
      return { ...state, saved: draft };
  }
}

/** Whether a set's colors or Linked switch differ between two themes. */
export function modeChanged(a: ProjectTheme, b: ProjectTheme, mode: ThemeMode): boolean {
  const x = a.colors[mode];
  const y = b.colors[mode];
  return (
    a.linked[mode] !== b.linked[mode] ||
    (Object.keys(x) as (keyof ThemeColors)[]).some((key) => x[key] !== y[key])
  );
}

/** The save bar's entry for a set: "Theme (dark colors)". */
export const themeFieldLabel = (mode: ThemeMode) => `Theme (${mode} colors)`;

/** The save bar's entry for a changed preset. */
export const THEME_PRESET_FIELD = "Theme preset";

/**
 * The save bar's entries: "Theme preset" when the preset differs from the
 * saved one (picking Custom, or a preset whose colors happen to match, still
 * counts, so the choice isn't lost on revisit), then one per set whose colors
 * or Linked switch differ. Comparing values, so undoing an edit by hand
 * drops it.
 */
export function changedThemeFields({ saved, draft }: ThemeDraftState): string[] {
  return [
    ...(saved.preset !== draft.preset ? [THEME_PRESET_FIELD] : []),
    ...THEME_MODES.filter((mode) => modeChanged(saved, draft, mode)).map(themeFieldLabel),
  ];
}
