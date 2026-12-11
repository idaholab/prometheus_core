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

import { BrandingTab } from "./BrandingTab";
import { useProjectBrandingDraft } from "./useProjectBrandingDraft";

/**
 * Project settings › Branding & customization with its controls working:
 * edits stay in a draft until Save, which writes them to the branding store
 * for the session (no backend yet). BrandingTab draws it, and
 * useProjectBrandingDraft holds the edit state.
 */
export function ProjectBrandingTab() {
  return <BrandingTab {...useProjectBrandingDraft()} />;
}
