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
import { Bot, Mail, UsersRound } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { Tabs } from "@/components/ui/Tabs";
import { AdminOidcProviders } from "./AdminOidcProviders";
import { AdminSigningKeys } from "./AdminSigningKeys";
import { AdminUsers } from "./AdminUsers";
import { OrgBranding } from "./OrgBranding";
import { ORG_BRANDING_PLACEHOLDER } from "./orgBrandingPlaceholders";
import { orgSettingsTabs, type OrgSettingsTab } from "./orgSettingsTabs";

const PANEL_ID = "org-settings-panel";

const noop = () => {};

/** A tab with no screen yet: what it will hold, and that it isn't built. */
function NotBuiltYet({ icon, hint }: { icon: ReactNode; hint: string }) {
  return (
    <EmptyState
      size="page"
      icon={icon}
      title="Not built yet"
      hint={`${hint} This tab doesn't have a screen yet.`}
    />
  );
}

/** A built tab's screen, or what an unbuilt tab will hold. */
type Panel = (() => ReactNode) | { icon: ReactNode; hint: string };

const PANELS: Record<OrgSettingsTab, Panel> = {
  // Members & roles shows the existing users list until that tab is designed
  members: () => <AdminUsers />,
  groups: { icon: <UsersRound size={24} />, hint: "Groups of org members, to give people access together." },
  agents: {
    icon: <Bot size={24} />,
    hint: "Which agents the org's projects can use, and what they're allowed to do.",
  },
  // Placeholder content, and the controls report nowhere yet: Org settings 3/3
  // (PPLT-618) makes them work and the save bar show
  branding: () => (
    <OrgBranding
      content={ORG_BRANDING_PLACEHOLDER}
      changedFields={[]}
      onNameChange={noop}
      onLogoFile={noop}
      onUseDefaultLogo={noop}
      onPresetChange={noop}
      onDiscard={noop}
      onSave={noop}
    />
  ),
  "identity-providers": () => <AdminOidcProviders />,
  "signing-keys": () => <AdminSigningKeys />,
  email: {
    icon: <Mail size={24} />,
    hint: "The mail server the platform sends sign-in and notification emails through.",
  },
};

interface LayoutOrgSettingsProps {
  tab: OrgSettingsTab;
  /** Show the PLATFORM tabs (deployment-wide settings), for a platform admin. */
  showPlatform: boolean;
  onTabChange: (tab: OrgSettingsTab) => void;
}

/**
 * Org settings (Figma F′.4): the tab row, then the selected tab's panel.
 * PageOrgSettings owns which tab is showing and who sees the PLATFORM group.
 */
export function LayoutOrgSettings({ tab, showPlatform, onTabChange }: LayoutOrgSettingsProps) {
  const tabs = orgSettingsTabs(showPlatform);
  const current = tabs.find((t) => t.id === tab) ?? tabs[0];
  const panel = PANELS[current.id];
  const built = typeof panel === "function";
  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <Tabs
        label="Org settings"
        tabs={tabs}
        selected={current.id}
        onChange={onTabChange}
        panelId={PANEL_ID}
        className="px-6 pt-2"
      />
      <div
        id={PANEL_ID}
        role="tabpanel"
        aria-label={current.label}
        // A "Not built yet" panel has nothing to focus, so the panel itself
        // takes focus (WAI-ARIA tabs), as Project settings does
        tabIndex={built ? undefined : 0}
        className="flex flex-1 overflow-hidden outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-mark"
      >
        {built ? panel() : <NotBuiltYet icon={panel.icon} hint={panel.hint} />}
      </div>
    </div>
  );
}
