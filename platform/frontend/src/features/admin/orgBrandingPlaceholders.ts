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

/* Placeholder content for Org settings › Branding & customization (Figma
 * F′.4), until the org branding API loads it. Fake demo data, not app logic. */
import type { SegmentedChoiceOption } from "@/components/ui/SegmentedChoice";

/** The theme presets an org can start its projects with. */
export type OrgThemePreset = "prometheus" | "graphite" | "lab-green" | "custom";

export interface OrgBrandingContent {
  /** The org's name, shown on sign-in, in emails and in the org switcher. */
  name: string;
  /** The org's own logo. Without one, the Avatar shows the name's initials. */
  logoUrl?: string;
  /** The presets to pick from, each with its own color dots. */
  presets: readonly SegmentedChoiceOption<OrgThemePreset>[];
  /** The preset the org's projects start with. */
  preset: OrgThemePreset;
}

/* The swatches are each preset's own colors, content rather than app styling.
 * The default preset shows the app's tokens, so it follows the theme. The
 * org's name and logo aren't here: they're the branding store's
 * (features/shell), the one source the sidebar reads too. */
export const ORG_BRANDING_PLACEHOLDER: Omit<OrgBrandingContent, "name" | "logoUrl"> = {
  presets: [
    {
      value: "prometheus",
      label: "Prometheus (default)",
      swatches: ["var(--color-primary)", "var(--color-secondary)", "var(--color-base-300)"],
    },
    { value: "graphite", label: "Graphite", swatches: ["#64748b", "#94a3b8", "#1e293b"] },
    { value: "lab-green", label: "Lab green", swatches: ["#0f766e", "#10b981", "#064e3b"] },
    // Shown but not pickable until the color editor is built (a later ticket)
    { value: "custom", label: "Custom…", swatches: ["#0e7490", "#f59e0b", "#164e63"], disabled: true },
  ],
  preset: "prometheus",
};
