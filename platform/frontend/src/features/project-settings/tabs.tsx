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

import type { ReactNode } from "react";
import { Bot, Database, Palette, SlidersHorizontal, Users } from "lucide-react";

/** The Project settings tabs, in Figma G′.6 order. Each id is its URL segment. */
export type ProjectSettingsTab = "members" | "data-sources" | "agents" | "branding" | "defaults";

export interface ProjectSettingsTabInfo {
  id: ProjectSettingsTab;
  label: string;
  /** For the tab's empty state, until it has a screen. */
  icon: ReactNode;
  /** What the tab will hold, for its empty state. */
  holds: string;
}

export const PROJECT_SETTINGS_TABS: ProjectSettingsTabInfo[] = [
  {
    id: "members",
    label: "Members & roles",
    icon: <Users size={22} />,
    holds: "who is in this project and what each person can do",
  },
  {
    id: "data-sources",
    label: "Data sources",
    icon: <Database size={22} />,
    holds: "the data sources this project reads from and where its artifacts are kept",
  },
  {
    id: "agents",
    label: "Agents & policies",
    icon: <Bot size={22} />,
    holds: "which agents this project can use and the rules they follow",
  },
  {
    id: "branding",
    label: "Branding & customization",
    icon: <Palette size={22} />,
    holds: "the project's name, logo and theme, which replace the org's inside this project",
  },
  {
    id: "defaults",
    label: "Defaults",
    icon: <SlidersHorizontal size={22} />,
    holds: "the starting values for new chats, jobs and workflows in this project",
  },
];

/** The tab Project settings opens on when the URL names none. */
export const DEFAULT_PROJECT_SETTINGS_TAB: ProjectSettingsTab = "members";

/** Whether a URL segment names a Project settings tab. */
export function isProjectSettingsTab(value: string | undefined): value is ProjectSettingsTab {
  return PROJECT_SETTINGS_TABS.some((tab) => tab.id === value);
}
