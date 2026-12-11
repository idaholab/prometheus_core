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

import { Navigate, useNavigate, useParams } from "react-router";
import { projectSettingsPath } from "@/app/paths";
import {
  DEFAULT_PROJECT_SETTINGS_TAB,
  isProjectSettingsTab,
  LayoutProjectSettings,
} from "@/features/project-settings";
import { useBranding, usePageHeader } from "@/features/shell";

/** For the Branding & customization controls that PPLT-620 makes work. */
const notYet = () => {};

/**
 * Project settings page (Figma G′.6): owns which tab is showing, which lives
 * in the URL (/project-settings/<tab>) so a tab can be linked and reloaded.
 * /project-settings alone, or a tab the page doesn't know, goes to the first tab.
 */
export function PageProjectSettings() {
  usePageHeader({ title: "Project settings" });
  const branding = useBranding();
  const { tab } = useParams();
  const navigate = useNavigate();

  if (!isProjectSettingsTab(tab))
    return <Navigate to={projectSettingsPath(DEFAULT_PROJECT_SETTINGS_TAB)} replace />;

  return (
    <LayoutProjectSettings
      tab={tab}
      // The fields start from the branding store, which holds placeholder
      // content until the API lands. Nothing changes yet, so the save bar
      // stays hidden: PPLT-620 wires up editing, the logo and saving.
      branding={{
        branding,
        onLogoFile: notYet,
        onUseOrgLogo: notYet,
        changedFields: [],
        onDiscard: notYet,
        onSave: notYet,
      }}
      // Replace, so arrowing along the tab row doesn't fill the Back history.
      onTabChange={(next) => navigate(projectSettingsPath(next), { replace: true })}
    />
  );
}
