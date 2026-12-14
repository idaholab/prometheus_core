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
import { orgSettingsPath } from "@/app/paths";
import { DEFAULT_ORG_SETTINGS_TAB, LayoutOrgSettings, orgSettingsTabFrom } from "@/features/admin";
import { isPlatformAdmin, useCurrentUser } from "@/features/auth";

/**
 * Org settings page: owns which tab is showing, kept in the URL as the last
 * segment (/org-settings/signing-keys) so a reload or a shared link opens the
 * same tab. The bare path, an unknown tab, or a PLATFORM tab for someone who
 * isn't a platform admin goes to Members & roles. The route's guard keeps
 * everyone but admins out.
 */
export function PageOrgSettings() {
  const { tab: param } = useParams();
  const navigate = useNavigate();
  const user = useCurrentUser();
  const showPlatform = isPlatformAdmin(user);
  const tab = orgSettingsTabFrom(param, showPlatform);

  // Signed out: endSession clears the user before it navigates to Login, so render nothing
  // here rather than redirect to Members & roles and override that navigation
  if (user === null) return null;
  if (tab === null) return <Navigate to={orgSettingsPath(DEFAULT_ORG_SETTINGS_TAB)} replace />;
  return (
    <LayoutOrgSettings
      tab={tab}
      showPlatform={showPlatform}
      // Replace, not push, so Back leaves the page instead of stepping through every tab clicked
      onTabChange={(next) => navigate(orgSettingsPath(next), { replace: true })}
    />
  );
}
