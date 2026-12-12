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

/* What Org settings › Branding & customization last saved, kept in this
 * browser (lib/brandingStorage) until the org branding API stores it. The org name and logo live in
 * the branding store (features/shell), the one source the sidebar header
 * reads, so the tab starts from it and Save writes them back there. The
 * default preset and the org's Custom… colors are kept here. It's reset after
 * each test (lib/sessionState), and goes when the API lands. */
import { type Branding, setBranding } from "@/features/shell";
import { isStoredTheme, PLACEHOLDER_PROJECT_THEME, type ProjectTheme } from "@/features/branding";
import { storeBranding, type StoredBrandingEntry } from "@/lib/brandingStorage";
import { registerSessionReset } from "@/lib/sessionState";
import { ORG_BRANDING_PLACEHOLDER, type OrgThemePreset } from "./orgBrandingPlaceholders";

/** The values a user edits on the tab. */
export interface OrgBrandingValues {
  name: string;
  /** The org's own logo. Undefined means the default Prometheus logo. */
  logoUrl?: string;
  preset: OrgThemePreset;
}

let savedPreset: OrgThemePreset = ORG_BRANDING_PLACEHOLDER.preset;

/** The org's Custom… colors before any save: the Custom… chip's own colors, Linked on in both sets. */
const PLACEHOLDER_CUSTOM_THEME: ProjectTheme = {
  preset: "custom",
  linked: { dark: true, light: true },
  colors: PLACEHOLDER_PROJECT_THEME,
};
let savedCustomTheme = PLACEHOLDER_CUSTOM_THEME;

/** The org's last saved Custom… colors, which the color editor opens on. */
export function savedOrgCustomTheme(): ProjectTheme {
  return savedCustomTheme;
}

/** The key the org's preset and Custom… colors have in lib/brandingStorage. */
export const ORG_STORAGE_KEY = "org";

/**
 * Stores what changed, the preset or the Custom… colors, in this browser,
 * keeping the other as stored, so a save made before the stored branding
 * loaded can't write the placeholder over it. The name and logo go with the
 * branding store.
 */
function store(patch: { preset: OrgThemePreset } | { customTheme: ProjectTheme }): void {
  const fallback = { preset: savedPreset, customTheme: savedCustomTheme };
  void storeBranding(ORG_STORAGE_KEY, (current) => ({
    values: { ...fallback, ...current?.values, ...patch },
    logos: {},
  }));
}

/** Keeps the org's Custom… colors, in this browser too. Only called once they pass the contrast check. */
export function saveOrgCustomTheme(theme: ProjectTheme): void {
  savedCustomTheme = theme;
  store({ customTheme: theme });
}

/** Puts back the preset and Custom… colors this browser last stored, as the app starts. Each is ignored if it doesn't fit. */
export function restoreOrgBranding(entry: StoredBrandingEntry | undefined): void {
  const preset = entry?.values.preset;
  const customTheme = entry?.values.customTheme;
  const known = ORG_BRANDING_PLACEHOLDER.presets.find((option) => option.value === preset);
  if (known) savedPreset = known.value;
  if (isStoredTheme(customTheme)) savedCustomTheme = customTheme;
}

/** The last saved values: the org's name and logo from `branding`, and the saved preset. */
export function savedOrgBranding(branding: Pick<Branding, "orgName" | "orgLogoUrl">): OrgBrandingValues {
  return { name: branding.orgName, logoUrl: branding.orgLogoUrl ?? undefined, preset: savedPreset };
}

/** Keeps the preset for the session, and writes the name and logo to the branding store for the sidebar. */
export function saveOrgBranding(values: OrgBrandingValues): void {
  // Only a preset this save changed, so a name-only Save after a slow load
  // leaves the stored one
  if (values.preset !== savedPreset) store({ preset: values.preset });
  savedPreset = values.preset;
  setBranding({ orgName: values.name, orgLogoUrl: values.logoUrl ?? null });
}

/** Back to the placeholder preset and Custom… colors: after each test, not on sign-out. */
export function resetSavedOrgBranding(): void {
  savedPreset = ORG_BRANDING_PLACEHOLDER.preset;
  savedCustomTheme = PLACEHOLDER_CUSTOM_THEME;
}
registerSessionReset(resetSavedOrgBranding);
