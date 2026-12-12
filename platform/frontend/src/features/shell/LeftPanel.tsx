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
import { NavLink } from "react-router";
import { MessageSquarePlus, PanelLeft } from "lucide-react";
import { isPlatformAdmin, useCurrentUser } from "@/features/auth";
import { Button } from "@/components/ui/Button";
import { ProjectSwitcher } from "./ProjectSwitcher";
import { NAV_ITEMS, ADMIN_NAV_ITEM, PROJECT_SETTINGS_NAV_ITEM, type NavId, type NavItem } from "./nav";

interface Props {
  isOpen: boolean;
  onToggle: () => void;
  /** The URL of each destination. */
  navPaths: Record<NavId, string>;
  /** Called on every nav click, including the current section. */
  onNavSelect?: (id: NavId) => void;
  /** Only used by the collapsed rail's icon button — the expanded state's
   * "New Chat" affordance belongs to the chat-history block in `children`. */
  onNewChat: () => void;
  /** Chat history, project list, etc. — kept as a slot so this stays a thin,
   * prop-only presentational shell. Rendered only when expanded. */
  children?: ReactNode;
}

function NavItemLink({
  item,
  to,
  collapsed,
  onSelect,
}: {
  item: NavItem;
  to: string;
  collapsed: boolean;
  onSelect?: (id: NavId) => void;
}) {
  // NavLink marks the current section with aria-current="page" itself. `end`
  // keeps Home ("/") from matching every URL.
  return (
    <NavLink
      to={to}
      end={to === "/"}
      onClick={() => onSelect?.(item.id)}
      title={item.label}
      className={({ isActive }) =>
        `flex items-center rounded-lg border-l-2 text-sm transition-colors cursor-pointer ${
          collapsed ? "size-9 justify-center" : "w-full gap-2.5 px-2.5 py-2"
        } ${
          isActive
            ? "border-primary-mark bg-tint-primary-strong font-semibold text-base-content"
            : "border-transparent text-content-subtle hover:bg-base-300 hover:text-base-content"
        }`
      }
    >
      <span className="flex size-[18px] shrink-0 items-center justify-center">{item.icon}</span>
      {!collapsed && <span className="truncate">{item.label}</span>}
    </NavLink>
  );
}

/**
 * The app shell's left sidebar — the primary navigation (Figma nav list), plus
 * brand, the chat-history slot, and Project settings and a role-gated Org
 * settings entry pinned to the bottom. Collapses to a 64px icon rail, which keeps
 * a new-chat button of its own since the history block (and the "New Chat"
 * button inside it) is hidden while collapsed.
 */
export function LeftPanel({ isOpen, onToggle, navPaths, onNavSelect, onNewChat, children }: Props) {
  const collapsed = !isOpen;
  const isAdmin = isPlatformAdmin(useCurrentUser());

  return (
    <aside
      className={`${isOpen ? "w-64 overflow-hidden" : "w-16 overflow-visible"} flex flex-col border-r border-base-300 bg-base-200 transition-[width] duration-200`}
    >
      <div className="p-2 pb-0">
        <ProjectSwitcher collapsed={collapsed} />
      </div>

      {/* Collapse toggle */}
      <div className={`flex px-2 pb-2 ${collapsed ? "justify-center" : "justify-end"}`}>
        <Button
          variant="ghost"
          size="sm"
          icon={<PanelLeft />}
          muted={false}
          ariaLabel={isOpen ? "Collapse sidebar" : "Expand sidebar"}
          tooltipPlacement={isOpen ? "left" : "right"}
          onClick={onToggle}
        />
      </div>

      {/* Primary nav */}
      <nav className={`flex flex-col gap-1 px-2 ${collapsed ? "items-center" : ""}`}>
        {NAV_ITEMS.map((item) => (
          <NavItemLink
            key={item.id}
            item={item}
            to={navPaths[item.id]}
            collapsed={collapsed}
            onSelect={onNavSelect}
          />
        ))}
      </nav>

      {/* Chat history (expanded), or a new-chat icon button (collapsed) */}
      {collapsed ? (
        <>
          <div className="mt-3 flex justify-center">
            <Button
              variant="ghost"
              size="sm"
              icon={<MessageSquarePlus />}
              ariaLabel="New chat"
              tooltipPlacement="right"
              onClick={onNewChat}
            />
          </div>
          <div className="flex-1" />
        </>
      ) : (
        <>
          <div className="mx-3 my-3 border-t border-base-300" />
          <div className="min-h-0 flex-1 overflow-y-auto px-2">{children}</div>
        </>
      )}

      {/* Pinned bottom: Project settings, then Org settings (role-gated) */}
      <div className={`flex flex-col gap-1 border-t border-base-300 p-2 ${collapsed ? "items-center" : ""}`}>
        <NavItemLink
          item={PROJECT_SETTINGS_NAV_ITEM}
          to={navPaths["project-settings"]}
          collapsed={collapsed}
          onSelect={onNavSelect}
        />
        {isAdmin && (
          <NavItemLink
            item={ADMIN_NAV_ITEM}
            to={navPaths["org-settings"]}
            collapsed={collapsed}
            onSelect={onNavSelect}
          />
        )}
      </div>
    </aside>
  );
}
