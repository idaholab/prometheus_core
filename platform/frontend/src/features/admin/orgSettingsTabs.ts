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

/**
 * The Org settings tabs (Figma F′.4): the org's own tabs, then the PLATFORM
 * group, which holds deployment-wide settings only a platform admin sees.
 * JSX-free, so it can be tested in Node.
 */
import type { Tab } from "@/components/ui/Tabs";

export type OrgSettingsTab =
  "members" | "groups" | "agents" | "branding" | "identity-providers" | "signing-keys" | "email";

/** The tab the page opens on, and the one an unknown or hidden tab falls back to. */
export const DEFAULT_ORG_SETTINGS_TAB: OrgSettingsTab = "members";

const ORG_TABS: Tab<OrgSettingsTab>[] = [
  { id: "members", label: "Members & roles" },
  { id: "groups", label: "Groups" },
  { id: "agents", label: "Agents & policies" },
  { id: "branding", label: "Branding & customization" },
];

const PLATFORM_TABS: Tab<OrgSettingsTab>[] = [
  { id: "identity-providers", label: "Identity providers", divider: "Platform" },
  { id: "signing-keys", label: "Signing keys" },
  { id: "email", label: "Email (SMTP)" },
];

/** The tabs to show: the org's own, plus the PLATFORM group for a platform admin. */
export function orgSettingsTabs(showPlatform: boolean): Tab<OrgSettingsTab>[] {
  return showPlatform ? [...ORG_TABS, ...PLATFORM_TABS] : ORG_TABS;
}

/** The tab a URL's tab segment names, if it's one of the tabs shown; else null, and the page
 * goes to the default tab. */
export function orgSettingsTabFrom(value: string | undefined, showPlatform: boolean): OrgSettingsTab | null {
  return orgSettingsTabs(showPlatform).find((tab) => tab.id === value)?.id ?? null;
}
