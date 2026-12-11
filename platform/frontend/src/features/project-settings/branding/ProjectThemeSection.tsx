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

import { SaveBar } from "@/components/ui/SaveBar";
import { ThemeCard } from "./ThemeCard";
import { PLACEHOLDER_PREVIEW_JOB, PLACEHOLDER_THEME_PRESETS } from "./themePlaceholders";
import { useProjectThemeDraft } from "./useProjectThemeDraft";

/**
 * The Theme card working on placeholder content: useProjectThemeDraft holds
 * the saved and draft theme, ThemeCard draws it, and the save bar lists
 * "Theme (dark colors)" and "Theme (light colors)" with Discard and Save.
 *
 * The save bar is here while the Theme card is the only one on the Branding
 * tab whose fields change. When the Name and Logo cards' edits land
 * (PPLT-620), the tab calls useProjectThemeDraft itself and puts these
 * entries in its one save bar, as Org branding does.
 */
export function ProjectThemeSection({ id = "branding-theme" }: { id?: string }) {
  const { changedFields, onDiscard, onSave, ...card } = useProjectThemeDraft();
  return (
    <>
      <ThemeCard id={id} presets={PLACEHOLDER_THEME_PRESETS} previewJob={PLACEHOLDER_PREVIEW_JOB} {...card} />
      <SaveBar changedFields={changedFields} onDiscard={onDiscard} onSave={onSave} />
    </>
  );
}
