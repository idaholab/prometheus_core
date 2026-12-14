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

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { confirmProjectSwitch } from "@/lib/useLeaveGuard";
import { BrandHeaderView } from "./BrandHeader";
import {
  PROJECT_IDS,
  PROJECT_LOGO_NOTES,
  selectProject,
  useBranding,
  useBrandingDocumentTitle,
  useBrandingFavicon,
  useProjects,
  type ProjectId,
} from "./store/branding";

/** What the menu says under the projects (Figma S′.1m). */
export const PROJECT_SWITCH_NOTE =
  "Switching projects swaps the branding. Chats, jobs and artifacts are shared for now.";

/**
 * The top of the sidebar as the project switcher (Figma S′.1m, PPLT-627): the
 * picked project's brand block is a button that opens a menu of projects,
 * Prometheus and ONIQS for now. Picking one swaps the branding across the app
 * and is remembered in this browser. The menu is a menu of radio items, so a
 * screen reader hears which project is picked.
 *
 * Keys: Enter, Space or Arrow Down opens it on the picked project, Arrow Up on
 * the last; arrows, Home and End move; Enter or Space picks; Escape closes and
 * puts focus back on the button, and Tab closes it. A click outside closes it
 * too. On the collapsed rail the button shows only the logo, and the menu
 * opens beside the rail.
 *
 * The full switcher (find, new, all projects) is PPLT-649. It also keeps the
 * browser tab's title and icon in step with the branding.
 */
export function ProjectSwitcher({ collapsed }: { collapsed: boolean }) {
  useBrandingDocumentTitle();
  useBrandingFavicon();
  const branding = useBranding();
  const { projectId, projects } = useProjects();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  const noteId = useId();
  // Where the menu sits, against the window: the sidebar clips what's wider
  // than itself, and the menu is wider (Figma S′.1m)
  const [place, setPlace] = useState({ top: 0, left: 0 });

  const openAt = (index: number) => {
    setActive(index);
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  // Close on a click or tap outside the button and menu
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current!.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // Under the button, or beside it on the collapsed rail, 8px off
  useLayoutEffect(() => {
    if (!open) return;
    const box = buttonRef.current!.getBoundingClientRect();
    setPlace(collapsed ? { top: box.top, left: box.right + 8 } : { top: box.bottom + 8, left: box.left });
  }, [open, collapsed]);

  // The menu takes focus when it opens, and focus follows the active project
  useEffect(() => {
    if (open) itemRefs.current[active]?.focus();
  }, [open, active]);

  const picked = PROJECT_IDS.indexOf(projectId);
  const last = PROJECT_IDS.length - 1;

  const onButtonKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    openAt(event.key === "ArrowDown" ? picked : last);
  };

  const onMenuKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Tab") {
      close(false);
      return;
    }
    const keys: Record<string, () => void> = {
      ArrowDown: () => setActive((i) => (i + 1) % PROJECT_IDS.length),
      ArrowUp: () => setActive((i) => (i - 1 + PROJECT_IDS.length) % PROJECT_IDS.length),
      Home: () => setActive(0),
      End: () => setActive(last),
      Escape: () => close(true),
    };
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  // A project's unsaved settings draft asks first, as leaving its page does
  const choose = async (id: ProjectId) => {
    close(true);
    if (id === projectId || (await confirmProjectSwitch())) selectProject(id);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={collapsed ? branding.projectName : undefined}
        onClick={() => (open ? close(true) : openAt(picked))}
        onKeyDown={onButtonKeyDown}
        className={`relative block w-full cursor-pointer rounded-[10px] text-left hover:bg-fill-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-mark ${
          open ? "bg-fill-hover" : ""
        }`}
      >
        {/* The visible text is the button's name (WCAG 2.5.3), then what it does */}
        <BrandHeaderView branding={branding} collapsed={collapsed} />
        <span className="sr-only">Switch project</span>
        {!collapsed && (
          <ChevronsUpDown
            aria-hidden="true"
            size={16}
            className="absolute top-[22px] right-3 text-content-subtle"
          />
        )}
      </button>
      {open && (
        <div
          id={menuId}
          style={place}
          className="menu-panel fixed z-30 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-0.5 rounded-2xl p-2"
        >
          <p className="m-0 px-2.5 py-2 text-[10px] leading-[13px] font-semibold tracking-[0.15em] text-content-subtle uppercase">
            Projects
          </p>
          <ul
            role="menu"
            aria-label="Projects"
            aria-describedby={noteId}
            onKeyDown={onMenuKeyDown}
            className="m-0 flex list-none flex-col gap-0.5 p-0"
          >
            {PROJECT_IDS.map((id, i) => {
              const project = projects[id];
              const checked = id === projectId;
              return (
                <li key={id} role="none">
                  <button
                    ref={(element) => {
                      itemRefs.current[i] = element;
                    }}
                    type="button"
                    role="menuitemradio"
                    aria-checked={checked}
                    aria-labelledby={`${menuId}-${id}-name`}
                    aria-describedby={`${menuId}-${id}-note`}
                    tabIndex={i === active ? 0 : -1}
                    onClick={() => choose(id)}
                    onMouseEnter={() => setActive(i)}
                    className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-base-content hover:bg-fill-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-base-content ${
                      checked ? "bg-tint-primary-strong" : ""
                    }`}
                  >
                    <Avatar
                      name={project.projectName}
                      src={project.projectLogoUrl ?? undefined}
                      fallback="mark"
                      decorative
                    />
                    <span className="flex min-w-0 flex-1 flex-col gap-px">
                      <span
                        id={`${menuId}-${id}-name`}
                        className={`truncate text-[13px] leading-[17px] ${checked ? "font-semibold" : "font-medium"}`}
                      >
                        {project.projectName}
                      </span>
                      <span
                        id={`${menuId}-${id}-note`}
                        className="truncate text-[11px] leading-[14px] text-content-subtle"
                      >
                        {PROJECT_LOGO_NOTES[id]}
                      </span>
                    </span>
                    {checked && <Check aria-hidden="true" size={14} className="shrink-0 text-base-content" />}
                  </button>
                </li>
              );
            })}
          </ul>
          <div role="separator" className="my-0.5 h-px bg-line" />
          <p id={noteId} className="m-0 px-2.5 py-1.5 text-xs text-content-muted">
            {PROJECT_SWITCH_NOTE}
          </p>
        </div>
      )}
    </div>
  );
}
