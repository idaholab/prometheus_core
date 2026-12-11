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

/* What a project theme is made of, for the Theme card (Figma G′.6). The card
 * and its placeholder content share these, and the theme editor (PPLT-622)
 * and the branding API will too. */
import type { SegmentedChoiceOption } from "@/components/ui/SegmentedChoice";
import type { JobSegment } from "@/features/jobs";

/** One mode's colors, each as "#RRGGBB". Text colors aren't set: they're worked out from these. */
export interface ThemeColors {
  primary: string;
  secondary: string;
  accent: string;
  /** The page surface. */
  page: string;
  /** Panels and cards. */
  panels: string;
  /** Lines and borders. */
  lines: string;
}

/** Light and dark each have their own colors. */
export type ThemeMode = "dark" | "light";

/** The status tones: their colors keep their meaning everywhere. */
export type StatusTone = "info" | "success" | "warning" | "error";

/**
 * A set's unlocked status colors, each "#RRGGBB". A tone that isn't here is
 * locked: the app works out its color for the theme's surfaces (PPLT-645).
 */
export type ThemeStatusColors = Partial<Record<StatusTone, string>>;

/** A preset chip: its name and three dots of its primary, secondary and accent. */
export type ThemePreset = SegmentedChoiceOption<string>;

/** The sample job card in the preview. */
export interface ThemePreviewJob {
  id: string;
  title: string;
  segments: JobSegment[];
}

/**
 * A project's theme as Save keeps it: the preset it came from ("custom" once
 * a color is edited), whether each set's Panels and Lines follow its Page
 * (Linked), each set's colors, and any status colors unlocked and set.
 */
export interface ProjectTheme {
  preset: string;
  linked: Record<ThemeMode, boolean>;
  colors: Record<ThemeMode, ThemeColors>;
  /** Each set's unlocked status colors. Left out, every status color is locked. */
  status?: Partial<Record<ThemeMode, ThemeStatusColors>>;
}
