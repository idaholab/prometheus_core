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

import { useState } from "react";
import { LayoutHome } from "@/features/dashboard";

interface PageHomeProps {
  /** Below lg the status panel is a drawer, opened from the header. LayoutApp
   * owns that state, since only one of the nav and the panel is open at a time. */
  statusDocked?: boolean;
  statusDrawerOpen?: boolean;
  onStatusDrawerClose?: () => void;
  onStatusDrawerOpen?: () => void;
  /** The chat's "Browse all workflows…": LayoutApp opens the Workflow Console. */
  onBrowseWorkflows?: () => void;
}

/**
 * Home page: owns the docked status rail's collapsed state. LayoutApp keeps it
 * mounted while another section is showing, so Chat keeps its scroll position
 * and any streaming reply. That is also why it must not call `usePageHeader`.
 */
export function PageHome({
  statusDocked,
  statusDrawerOpen,
  onStatusDrawerClose,
  onStatusDrawerOpen,
  onBrowseWorkflows,
}: PageHomeProps) {
  const [statusCollapsed, setStatusCollapsed] = useState(false);
  return (
    <LayoutHome
      statusCollapsed={statusCollapsed}
      onStatusCollapsedChange={setStatusCollapsed}
      statusDocked={statusDocked}
      statusDrawerOpen={statusDrawerOpen}
      onStatusDrawerClose={onStatusDrawerClose}
      onStatusDrawerOpen={onStatusDrawerOpen}
      onBrowseWorkflows={onBrowseWorkflows}
    />
  );
}
