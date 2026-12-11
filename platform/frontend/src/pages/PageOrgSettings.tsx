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

import { useSearchParams } from "react-router";
import { DEFAULT_ORG_SETTINGS_TAB, LayoutOrgSettings, orgSettingsTabFrom } from "@/features/admin";
import { isPlatformAdmin, useCurrentUser } from "@/features/auth";

/**
 * Org settings page: owns which tab is showing, kept in the URL as `?tab=` so
 * a reload or a shared link opens the same tab. The PLATFORM tabs show only
 * for a platform admin; a link to one of them opens Members & roles for
 * anyone else. The route's guard keeps everyone but admins out.
 */
export function PageOrgSettings() {
  const [params, setParams] = useSearchParams();
  const showPlatform = isPlatformAdmin(useCurrentUser());
  const tab = orgSettingsTabFrom(params.get("tab"), showPlatform);

  return (
    <LayoutOrgSettings
      tab={tab}
      showPlatform={showPlatform}
      // The default tab keeps the plain URL. Replace, not push, so Back leaves the page
      // instead of stepping through every tab clicked.
      onTabChange={(next) =>
        setParams(next === DEFAULT_ORG_SETTINGS_TAB ? {} : { tab: next }, { replace: true })
      }
    />
  );
}
