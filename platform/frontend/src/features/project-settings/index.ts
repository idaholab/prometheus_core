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

// What the rest of the app may import from features/project-settings. Anything
// else in this folder is internal to it.
export { LayoutProjectSettings } from "./LayoutProjectSettings";
export { DEFAULT_PROJECT_SETTINGS_TAB, isProjectSettingsTab } from "./tabs";
export type { ProjectSettingsTab } from "./tabs";
// Branding tab: the Theme card on placeholder content (PPLT-619)
export { ProjectThemeSection } from "./branding/ProjectThemeSection";
