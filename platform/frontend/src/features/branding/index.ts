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

// What the rest of the app may import from features/branding: the color
// editor that Project settings' Theme card and Org settings' Custom… default
// share, its draft hook, and the contrast and theme types they need. Anything
// else in this folder is internal to it.
export {
  ACCENT_HELP,
  BRANDING_NOT_STORED_NOTE,
  SECONDARY_HELP,
  THEME_APPLIES_NOTE,
  THEME_CONTRAST_WARNING_ID,
  ThemeCard,
  ThemeEditor,
} from "./ThemeCard";
export type { ThemeCardProps, ThemeEditorProps } from "./ThemeCard";
export { ADVANCED_PREVIEW_LABEL, ADVANCED_PREVIEW_NOTE, BrandingPreviewNote } from "./BrandingPreviewNote";
export { useProjectThemeDraft, useThemeDraft } from "./useProjectThemeDraft";
export type { ThemeDraftSource } from "./useProjectThemeDraft";
export { linkedBase } from "./linkedBase";
export {
  isStoredTheme,
  resetSavedProjectTheme,
  restoreProjectTheme,
  savedProjectTheme,
} from "./projectThemeSession";
export {
  PLACEHOLDER_ORG_THEME,
  PLACEHOLDER_PRESET_COLORS,
  PLACEHOLDER_PREVIEW_JOB,
  PLACEHOLDER_PROJECT_THEME,
  PLACEHOLDER_THEME_PRESETS,
} from "./themePlaceholders";
export type { ProjectTheme, ThemeColors, ThemeMode, ThemePreset, ThemePreviewJob } from "./themeTypes";
