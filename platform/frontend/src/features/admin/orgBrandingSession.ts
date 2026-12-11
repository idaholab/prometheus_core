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

/* What Org settings › Branding & customization last saved, kept for the
 * session until the org branding API stores it. The org name and logo also go
 * to the branding store (features/shell), so the sidebar header shows them. */
import { setBranding } from "@/features/shell";
import { ORG_BRANDING_PLACEHOLDER, type OrgThemePreset } from "./orgBrandingPlaceholders";

/** The values a user edits on the tab. */
export interface OrgBrandingValues {
  name: string;
  /** The org's own logo. Undefined means the default Prometheus logo. */
  logoUrl?: string;
  preset: OrgThemePreset;
}

const PLACEHOLDER_VALUES: OrgBrandingValues = {
  name: ORG_BRANDING_PLACEHOLDER.name,
  logoUrl: ORG_BRANDING_PLACEHOLDER.logoUrl,
  preset: ORG_BRANDING_PLACEHOLDER.preset,
};

let saved = PLACEHOLDER_VALUES;

/** The last saved values, or the placeholder content before any save. */
export function savedOrgBranding(): OrgBrandingValues {
  return saved;
}

/** Keeps the values for the session and shows the name and logo in the sidebar. */
export function saveOrgBranding(values: OrgBrandingValues): void {
  saved = values;
  setBranding({ orgName: values.name, orgLogoUrl: values.logoUrl ?? null });
}

/** Back to the placeholder content. For tests. */
export function resetSavedOrgBranding(): void {
  saved = PLACEHOLDER_VALUES;
}
