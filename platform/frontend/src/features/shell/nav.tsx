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
import {
  Cpu,
  Database,
  Files,
  GitBranch,
  Home,
  Settings,
  ShieldCheck,
  Shield,
  Terminal,
  Users,
} from "lucide-react";

/**
 * Primary navigation model for the app shell's left sidebar (Figma nav list).
 * Shared between LeftPanel (renders the items) and LayoutApp (derives the
 * header title). Each id has a URL in app/paths.ts.
 */
export type NavId =
  | "home"
  | "agent-registry"
  | "workflows"
  | "approval-queue"
  | "artifacts"
  | "project-management"
  | "data-management"
  | "jobs-console"
  | "project-settings"
  | "org-settings";

export interface NavItem {
  id: NavId;
  label: string;
  icon: ReactNode;
}

export const NAV_ITEMS: NavItem[] = [
  { id: "home", label: "Home", icon: <Home size={18} /> },
  { id: "agent-registry", label: "Agent Registry", icon: <Cpu size={18} /> },
  { id: "workflows", label: "Workflows", icon: <GitBranch size={18} /> },
  { id: "approval-queue", label: "Approval Queue", icon: <ShieldCheck size={18} /> },
  { id: "artifacts", label: "Artifacts", icon: <Files size={18} /> },
  { id: "project-management", label: "Project Management", icon: <Users size={18} /> },
  { id: "data-management", label: "Data Management", icon: <Database size={18} /> },
  { id: "jobs-console", label: "Jobs Console", icon: <Terminal size={18} /> },
];

/** Pinned to the bottom of the sidebar, above Org settings (Figma G′.6). Shown to
 * every signed-in user for now. */
export const PROJECT_SETTINGS_NAV_ITEM: NavItem = {
  id: "project-settings",
  label: "Project settings",
  icon: <Settings size={18} />,
};

/** Role-gated, pinned to the bottom of the sidebar (Figma F′.4). */
export const ADMIN_NAV_ITEM: NavItem = {
  id: "org-settings",
  label: "Org settings",
  icon: <Shield size={18} />,
};

export function navLabel(id: NavId): string {
  return [...NAV_ITEMS, PROJECT_SETTINGS_NAV_ITEM, ADMIN_NAV_ITEM].find((n) => n.id === id)?.label ?? "";
}
