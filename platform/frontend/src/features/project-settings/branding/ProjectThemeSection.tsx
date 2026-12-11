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

import { useState } from "react";
import { ThemeCard } from "./ThemeCard";
import {
  PLACEHOLDER_CONTRAST_FAILURE,
  PLACEHOLDER_ORG_THEME,
  PLACEHOLDER_PREVIEW_JOB,
  PLACEHOLDER_PROJECT_THEME,
  PLACEHOLDER_THEME_PRESETS,
} from "./themePlaceholders";
import type { ThemeColors, ThemeMode } from "./themeTypes";

/**
 * The Theme card on placeholder content, holding what its controls change in
 * local state so each one responds. The theme editor (PPLT-622) replaces this
 * with the real behavior: presets filling the colors, Linked working out
 * Panels and Lines, the contrast check, and the save bar.
 */
export function ProjectThemeSection({ id = "branding-theme" }: { id?: string }) {
  const [preset, setPreset] = useState("custom");
  const [mode, setMode] = useState<ThemeMode>("dark");
  const [themes, setThemes] = useState(PLACEHOLDER_PROJECT_THEME);
  const [linked, setLinked] = useState(true);

  const setColor = (key: keyof ThemeColors, value: string) =>
    setThemes((current) => ({ ...current, [mode]: { ...current[mode], [key]: value } }));

  return (
    <ThemeCard
      id={id}
      presets={PLACEHOLDER_THEME_PRESETS}
      preset={preset}
      onPresetChange={setPreset}
      mode={mode}
      onModeChange={setMode}
      colors={themes[mode]}
      onColorChange={setColor}
      linked={linked}
      onLinkedChange={setLinked}
      previewJob={PLACEHOLDER_PREVIEW_JOB}
      contrastFailure={PLACEHOLDER_CONTRAST_FAILURE}
      onUseOrgTheme={() => {
        setPreset("org");
        setThemes(PLACEHOLDER_ORG_THEME);
      }}
    />
  );
}
