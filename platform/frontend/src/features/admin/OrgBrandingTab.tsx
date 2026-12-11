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

import { OrgBranding } from "./OrgBranding";
import { ORG_BRANDING_PLACEHOLDER } from "./orgBrandingPlaceholders";
import { useOrgBrandingDraft } from "./useOrgBrandingDraft";

/**
 * Org settings › Branding & customization with its controls working: edits
 * stay in a draft until Save, which keeps them for the session (no backend
 * yet). OrgBranding draws it, and useOrgBrandingDraft holds the edit state.
 */
export function OrgBrandingTab() {
  const { values, ...draft } = useOrgBrandingDraft();
  return <OrgBranding content={{ ...ORG_BRANDING_PLACEHOLDER, ...values }} {...draft} />;
}
