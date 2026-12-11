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

/* Placeholder content for the project Theme card, from Figma G′.6. These are
 * the project's own colors, data the branding API will send, not app styling.
 * G′.6 draws only the dark set, so the light set is a made-up counterpart.
 * Delete this file when the branding API serves the project theme. */
import type { ThemeColors, ThemeMode, ThemePreset, ThemePreviewJob } from "./themeTypes";

/** The org's colors, which a new project starts from. */
export const PLACEHOLDER_ORG_THEME: Record<ThemeMode, ThemeColors> = {
  dark: {
    primary: "#4F46E5",
    secondary: "#0EA5E9",
    accent: "#4F46E5",
    page: "#0F172A",
    panels: "#0A1223",
    lines: "#050A19",
  },
  light: {
    primary: "#4F46E5",
    secondary: "#006D9E",
    accent: "#4F46E5",
    page: "#F8FAFC",
    panels: "#F1F5F9",
    lines: "#E2E8F0",
  },
};

/** This project's colors: a Custom theme (G′.6). */
export const PLACEHOLDER_PROJECT_THEME: Record<ThemeMode, ThemeColors> = {
  dark: {
    primary: "#0E7490",
    secondary: "#F59E0B",
    accent: "#164E63",
    page: "#0B1416",
    panels: "#081012",
    lines: "#050B0C",
  },
  light: {
    primary: "#0E7490",
    secondary: "#F59E0B",
    accent: "#164E63",
    page: "#F5FAFB",
    panels: "#EAF3F5",
    lines: "#D3E3E7",
  },
};

/** The preset chips, each with its primary, secondary and accent dots. */
export const PLACEHOLDER_THEME_PRESETS: ThemePreset[] = [
  { value: "org", label: "Org theme", swatches: ["#4F46E5", "#818CF8", "#1E1B4B"] },
  { value: "graphite", label: "Graphite", swatches: ["#64748B", "#94A3B8", "#1E293B"] },
  { value: "lab-green", label: "Lab green", swatches: ["#0F766E", "#10B981", "#064E3B"] },
  { value: "custom", label: "Custom", swatches: ["#0E7490", "#F59E0B", "#164E63"] },
];

/** The job in the preview: two steps done, one running, one to go. */
export const PLACEHOLDER_PREVIEW_JOB: ThemePreviewJob = {
  id: "JOB-4029",
  title: "Thermal-Hydraulic Solve [RC-7]",
  segments: [{ state: "done" }, { state: "done" }, { state: "running" }, { state: "pending" }],
};

/**
 * The colors each preset fills in, by its value. Custom has none: picking it
 * keeps the colors shown. Graphite's and Lab green's Panels and Lines are
 * what the Linked rule works out from their Page (linkedBase.test.ts checks).
 */
export const PLACEHOLDER_PRESET_COLORS: Record<string, Record<ThemeMode, ThemeColors>> = {
  org: PLACEHOLDER_ORG_THEME,
  graphite: {
    dark: {
      primary: "#64748B",
      secondary: "#94A3B8",
      accent: "#1E293B",
      page: "#111827",
      panels: "#0C1221",
      lines: "#050B19",
    },
    light: {
      primary: "#64748B",
      secondary: "#94A3B8",
      accent: "#1E293B",
      page: "#F9FAFB",
      panels: "#F2F3F4",
      lines: "#E5E6E7",
    },
  },
  "lab-green": {
    dark: {
      primary: "#0F766E",
      secondary: "#10B981",
      accent: "#064E3B",
      page: "#0A1512",
      panels: "#05100D",
      lines: "#020806",
    },
    light: {
      primary: "#0F766E",
      secondary: "#10B981",
      accent: "#064E3B",
      page: "#F4FBF8",
      panels: "#EDF4F1",
      lines: "#E0E7E4",
    },
  },
};
