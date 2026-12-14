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

import { EmptyState } from "@/components/ui/EmptyState";
import { Tabs } from "@/components/ui/Tabs";
import { useProjects } from "@/features/shell";
import { ProjectBrandingTab } from "./ProjectBrandingTab";
import { PROJECT_SETTINGS_TABS, type ProjectSettingsTab } from "./tabs";

const PANEL_ID = "project-settings-panel";

interface LayoutProjectSettingsProps {
  tab: ProjectSettingsTab;
  onTabChange: (tab: ProjectSettingsTab) => void;
}

/**
 * Project settings layout (Figma G′.6): the tab row under the header, then the
 * selected tab's panel. Branding & customization has its screen; the other
 * tabs show an empty state that says what they will hold. PageProjectSettings
 * owns which tab is showing.
 */
export function LayoutProjectSettings({ tab, onTabChange }: LayoutProjectSettingsProps) {
  const selected = PROJECT_SETTINGS_TABS.find((t) => t.id === tab)!;
  const { projectId } = useProjects();
  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <Tabs
        label="Project settings"
        tabs={PROJECT_SETTINGS_TABS}
        selected={tab}
        onChange={onTabChange}
        panelId={PANEL_ID}
        className="px-6 pt-3"
      />
      <div
        id={PANEL_ID}
        role="tabpanel"
        aria-label={selected.label}
        // The panel itself takes focus (WAI-ARIA tabs), as most tabs have nothing focusable yet.
        tabIndex={0}
        className="flex flex-1 flex-col overflow-y-auto outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-mark"
      >
        {tab === "branding" ? (
          // Keyed by the picked project, so a switch starts the drafts from its saved branding
          <ProjectBrandingTab key={projectId} />
        ) : (
          <div className="flex flex-1 flex-col p-6">
            <EmptyState
              size="page"
              icon={selected.icon}
              title={`${selected.label} isn't here yet`}
              hint={`This tab will hold ${selected.holds}.`}
            />
          </div>
        )}
      </div>
    </div>
  );
}
