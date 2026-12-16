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

// What the rest of the app may import from features/shell. Anything else
// in this folder is internal to it.
export { BrandHeaderView } from "./BrandHeader";
export { useLogoFallback } from "./useLogoFallback";
export { ACCOUNT_MENU_ID, Header } from "./Header";
export { LeftPanel, NAV_DRAWER_ID } from "./LeftPanel";
export { ProjectSwitcher } from "./ProjectSwitcher";
export { useSidebarOpen } from "./store/sidebar";
export { SettingsPanel } from "./SettingsPanel";
export { navLabel } from "./nav";
export type { NavId } from "./nav";
export { usePageHeader } from "./store/pageHeader";
export {
  logoCandidates,
  restoreBranding,
  selectProject,
  setBranding,
  useBranding,
  useProjects,
} from "./store/branding";
export type { Branding, ProjectId } from "./store/branding";
