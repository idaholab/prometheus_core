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

import { Fragment } from "react";
import { Bell, ChevronDown, LogOut, Menu, Monitor, Moon, PanelRight, Settings, Sun } from "lucide-react";
import { usePageHeaderOverride } from "./store/pageHeader";
import { useThemeChoice, type ThemeChoice } from "@/lib/useTheme";
import { useCurrentUser } from "@/features/auth";
import { Button } from "@/components/ui/Button";
import { MD_QUERY, useMediaQuery } from "@/lib/useMediaQuery";

/** A header toggle for a drawer: whether it is open, the drawer's id, and the toggle. */
export interface DrawerToggle {
  open: boolean;
  controls: string;
  onToggle: () => void;
}

interface Props {
  /** Active section label. Drives the breadcrumb and page title unless the
   * page overrides them with `usePageHeader`. */
  title: string;
  onLogout: () => void;
  onToggleSettings?: () => void;
  /** Below lg: the menu button at the left, which opens the nav drawer. */
  nav?: DrawerToggle;
  /** Below lg on Home: the panel button before the bell, for the status panel. */
  statusPanel?: DrawerToggle;
}

const APP_NAME = "Prometheus";
/** The account menu's button. Closing the settings drawer, opened from this menu, returns focus here. */
export const ACCOUNT_MENU_ID = "account-menu";

function initials(identifier?: string): string {
  if (!identifier) return "?";
  const base = identifier.split("@")[0];
  const parts = base.split(/[.\-_ ]+/).filter(Boolean);
  const chars = parts.length >= 2 ? parts[0][0] + parts[1][0] : base.slice(0, 2);
  return chars.toUpperCase();
}

const THEME_OPTIONS: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: "system", label: "System", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];

/** System / Light / Dark as a radio group, so a screen reader names the group
 * and announces the selected option, and the arrow keys move between them. */
function ThemePicker() {
  const [choice, setChoice] = useThemeChoice();
  return (
    <fieldset className="m-0 border-0 p-0 px-1 pb-2">
      <legend className="px-2 pb-1.5 text-[10px] font-semibold uppercase text-content-subtle">Theme</legend>
      <div className="grid grid-cols-3 gap-1 rounded-field bg-base-300 p-1">
        {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
          <label
            key={value}
            className="flex cursor-pointer flex-col items-center gap-1 rounded-field px-1 py-1.5 text-xs text-content-muted transition-colors hover:text-base-content has-checked:bg-base-100 has-checked:font-semibold has-checked:text-primary-ink has-focus-visible:outline-2 has-focus-visible:outline-primary-mark"
          >
            <input
              type="radio"
              name="theme"
              value={value}
              checked={choice === value}
              onChange={() => setChoice(value)}
              className="sr-only"
            />
            <Icon size={16} aria-hidden="true" />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * App header (Figma): breadcrumb + page title on the left; notifications and a
 * user-profile dropdown on the right. The theme picker, settings, and logout
 * live inside the dropdown.
 *
 * Below lg (Figma Small screens, P.4) a menu button leads, and on Home the
 * status panel's toggle comes before the bell. A long breadcrumb truncates
 * first, then the title, on one line; the full title is in its title attribute.
 * Every icon button is a 40px target. The browser tab's title is the branding's
 * (BrandHeader), not the page's.
 */
export function Header({ title, onLogout, onToggleSettings, nav, statusPanel }: Props) {
  const user = useCurrentUser();
  const override = usePageHeaderOverride();
  // The profile name and role show in the bar from md, and in the menu below
  // it. Only one is rendered, so the name is on the page once, not twice with
  // one copy hidden.
  const nameInBar = useMediaQuery(MD_QUERY);

  const crumbs = [title, ...(override?.trail ?? [])];
  const pageTitle = override?.title ?? crumbs[crumbs.length - 1];

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-base-300 bg-base-200 px-2 md:h-16 md:gap-3 md:px-4 lg:px-6">
      {nav && (
        <Button
          variant="ghost"
          size="md"
          icon={<Menu />}
          muted={false}
          ariaLabel="Open navigation"
          tooltipPlacement="right"
          ariaExpanded={nav.open}
          ariaControls={nav.controls}
          onClick={nav.onToggle}
          className="shrink-0"
        />
      )}
      {/* min-w-0 lets a long title truncate on narrow screens instead of
          wrapping out of the fixed-height bar. */}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <nav aria-label="Breadcrumb" className="min-w-0">
          {/* The whole trail shows at every width. When it is longer than the
              space, the leading crumbs truncate with an ellipsis first. The
              current crumb doesn't shrink (flexbox weights shrinking by width,
              so it would otherwise lose a few pixels early); only its max-width
              cuts it, once the others are down to their ellipsis */}
          <ol className="m-0 flex min-w-0 list-none items-center gap-1 overflow-hidden p-0 whitespace-nowrap text-[10px] text-content-subtle">
            <li className="min-w-0 truncate">INL / {APP_NAME}</li>
            {crumbs.map((crumb, i) => {
              const current = i === crumbs.length - 1;
              return (
                <Fragment key={i}>
                  <li aria-hidden="true" className="shrink-0">
                    /
                  </li>
                  <li
                    className={`min-w-0 truncate ${current ? "max-w-full shrink-0 text-primary-ink" : ""}`}
                    aria-current={current ? "page" : undefined}
                  >
                    {crumb}
                  </li>
                </Fragment>
              );
            })}
          </ol>
        </nav>
        <h1 className="m-0 truncate text-base font-bold text-base-content md:text-lg" title={pageTitle}>
          {pageTitle}
        </h1>
      </div>

      <div className="flex shrink-0 items-center gap-1 md:gap-3">
        {statusPanel && (
          <Button
            variant="ghost"
            size="md"
            icon={<PanelRight />}
            muted={false}
            ariaLabel={statusPanel.open ? "Close status panel" : "Open status panel"}
            tooltipPlacement="bottom"
            ariaExpanded={statusPanel.open}
            ariaControls={statusPanel.controls}
            onClick={statusPanel.onToggle}
          />
        )}
        <Button
          variant="ghost"
          size="md"
          icon={<Bell />}
          ariaLabel="Notifications"
          tooltipPlacement="bottom"
          muted={false}
        />
        <div className="hidden h-6 w-px bg-base-300 md:block" />
        <div className="dropdown dropdown-end">
          <div
            id={ACCOUNT_MENU_ID}
            tabIndex={0}
            role="button"
            aria-label={`Account: ${user?.identifier ?? "User"}`}
            className="flex min-h-10 min-w-10 items-center justify-center gap-2 rounded-md p-1 transition-colors hover:bg-base-300 cursor-pointer md:p-1.5"
          >
            <div className="flex size-8 items-center justify-center rounded-full bg-tint-primary-strong text-xs font-semibold text-base-content">
              {initials(user?.identifier)}
            </div>
            {nameInBar && (
              <div className="flex flex-col text-left">
                <span className="text-[13px] font-semibold leading-tight text-base-content">
                  {user?.identifier ?? "User"}
                </span>
                {user?.role && (
                  <span className="text-[10px] uppercase leading-tight text-content-subtle">{user.role}</span>
                )}
              </div>
            )}
            <ChevronDown size={14} className="hidden text-content-subtle md:block" />
          </div>
          <div tabIndex={0} className="menu-panel dropdown-content z-10 mt-2 w-56 p-2">
            {/* Below md the name and role move here from the bar */}
            {!nameInBar && (
              <div className="flex flex-col px-2 pb-2">
                <span className="truncate text-[13px] font-semibold text-base-content">
                  {user?.identifier ?? "User"}
                </span>
                {user?.role && <span className="text-[10px] uppercase text-content-subtle">{user.role}</span>}
              </div>
            )}
            <ThemePicker />
            <ul className="menu w-full border-t border-base-300 p-0 pt-2">
              {onToggleSettings && (
                <li>
                  <button onClick={onToggleSettings}>
                    <Settings size={16} />
                    Settings
                  </button>
                </li>
              )}
              <li>
                <button onClick={onLogout}>
                  <LogOut size={16} />
                  Log out
                </button>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </header>
  );
}
