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
 *   failing edit always has a way back to colors that pass. A preset locks
 *   every status color again; Reset keeps the saved theme's.
 * - Status colors are locked until unlocked. Unlocking starts from the app's
 *   own color, drawn as is rather than worked out for the theme, so the
 *   preview can change and a warning can appear at once. Unlocking or picking
 *   one switches the preset to Custom, and locking again goes back to the
 *   worked-out color.
 * - Applying a suggestion is a color edit in the set it's for. For Panels or
 *   Lines it turns Linked off in that set, since they can't be set while it's
 *   on, and for Page with Linked on, Panels and Lines follow it. */
import { followsLinkedRule, withLinkedBase } from "./linkedBase";
import type { FixableColor } from "./appColorPairs";
import { APP_STATUS_COLORS } from "./themeColors";
import { withColor } from "./themeCheck";
import type { ProjectTheme, StatusTone, ThemeColors, ThemeMode } from "./themeTypes";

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
  | { type: "unlock"; tone: StatusTone }
  | { type: "lock"; tone: StatusTone }
  | { type: "status"; tone: StatusTone; value: string }
  | { type: "suggestion"; mode: ThemeMode; color: FixableColor; value: string }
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
        // A preset is a whole theme, so its status colors are the locked ones
        draft: action.colors
          ? { ...draft, preset: action.preset, colors: action.colors, status: undefined }
          : { ...draft, preset: action.preset },
        base: action.colors ? { preset: action.preset, colors: action.colors } : state.base,
      };
    case "reset":
      return {
        ...state,
        draft: state.base
          ? { ...draft, preset: state.base.preset, colors: state.base.colors, status: undefined }
          : {
              ...draft,
              preset: state.saved.preset,
              colors: state.saved.colors,
              linked: state.saved.linked,
              status: state.saved.status,
            },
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
    case "unlock":
      // Starts from the app's own color, drawn as is, not worked out for the theme
      if (draft.status?.[mode]?.[action.tone]) return state;
      return {
        ...state,
        draft: {
          ...withColor(draft, mode, action.tone, APP_STATUS_COLORS[mode][action.tone]),
          preset: "custom",
        },
      };
    case "lock": {
      if (!draft.status?.[mode]?.[action.tone]) return state;
      const rest = { ...draft.status[mode] };
      delete rest[action.tone];
      return { ...state, draft: { ...draft, status: { ...draft.status, [mode]: rest } } };
    }
    case "status":
      if (!draft.status?.[mode]?.[action.tone] || draft.status[mode][action.tone] === action.value)
        return state;
      return { ...state, draft: { ...withColor(draft, mode, action.tone, action.value), preset: "custom" } };
    case "suggestion": {
      // For the set it names, which may not be the one shown
      const set = action.mode;
      const next = withColor(draft, set, action.color, action.value);
      const isLinked = draft.linked[set];
      if (isLinked && action.color === "page") {
        next.colors = { ...next.colors, [set]: withLinkedBase(next.colors[set], set) };
      } else if (isLinked && (action.color === "panels" || action.color === "lines")) {
        next.linked = { ...next.linked, [set]: false };
      }
      return { ...state, draft: { ...next, preset: "custom" } };
    }
    case "discard":
      return { ...state, draft: state.saved };
    case "saved":
      return { ...state, saved: draft };
  }
}

/** Whether a set's colors, Linked switch or unlocked status colors differ between two themes. */
export function modeChanged(a: ProjectTheme, b: ProjectTheme, mode: ThemeMode): boolean {
  const x = a.colors[mode];
  const y = b.colors[mode];
  const statusA = a.status?.[mode] ?? {};
  const statusB = b.status?.[mode] ?? {};
  const tones = new Set([...Object.keys(statusA), ...Object.keys(statusB)]) as Set<StatusTone>;
  return (
    a.linked[mode] !== b.linked[mode] ||
    (Object.keys(x) as (keyof ThemeColors)[]).some((key) => x[key] !== y[key]) ||
    [...tones].some((tone) => statusA[tone] !== statusB[tone])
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
