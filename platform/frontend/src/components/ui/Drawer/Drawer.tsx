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

import { useEffect, useRef, type ReactNode, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * Whether Tab can reach `el`. The selector alone also matches controls that
 * can't take focus, and a trap that ends on one lets Tab out of the drawer
 * (review-panel TECH-1): the Delete button in a closed "Chat options" menu,
 * or a link hidden by CSS. A closed <details> hides all but its <summary>;
 * checkVisibility() catches display: none and the like, where the browser has
 * it (jsdom doesn't).
 */
function canTakeFocus(el: HTMLElement): boolean {
  const closed = el.closest("details:not([open])");
  if (closed && el.closest("summary")?.parentElement !== closed) return false;
  return typeof el.checkVisibility !== "function" || el.checkVisibility();
}

function focusables(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(canTakeFocus);
}

/** The button that opens drawer `id`: the one whose aria-controls names it. */
function toggleFor(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[aria-controls="${id}"]`);
}

/**
 * While open: focus moves into the drawer (to the first focusable inside
 * `[data-drawer-focus]`, else the first in the drawer), Tab and Shift+Tab wrap
 * inside it, and Escape closes it. On close, if focus was still in the drawer
 * (or nowhere), it goes back to what had it when the drawer opened, usually the
 * toggle, or to the toggle if that is gone (review-panel FE-3). A click
 * elsewhere keeps its focus.
 */
function useDrawerFocus(ref: RefObject<HTMLElement | null>, id: string, open: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const drawer = ref.current;
    if (!open || !drawer) return;
    const opener = document.activeElement;
    const start = drawer.querySelector<HTMLElement>("[data-drawer-focus]") ?? drawer;
    (focusables(start)[0] ?? focusables(drawer)[0])?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      // A control inside that handles Escape itself (a rename field) prevents it
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables(drawer);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const inside = drawer.contains(document.activeElement);
      if (event.shiftKey && (!inside || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const active = document.activeElement;
      if (active && active !== document.body && !drawer.contains(active)) return;
      // The opener, unless it's gone, inside the drawer, or the page itself
      // (focus was nowhere, or its control was removed as the drawer opened)
      const back =
        opener instanceof HTMLElement &&
        opener !== document.body &&
        opener.isConnected &&
        !drawer.contains(opener)
          ? opener
          : toggleFor(id);
      back?.focus();
    };
  }, [ref, id, open]);
}

interface DrawerProps {
  /** Named by the toggle's aria-controls; focus returns to that toggle on close. */
  id: string;
  /** The panel's accessible name, e.g. "Navigation". */
  label: string;
  side: "left" | "right";
  open: boolean;
  onClose: () => void;
  /** Width from md up, e.g. "md:w-64". Below md the drawer is a full-screen sheet. */
  widthClass: string;
  /**
   * From lg up the panel docks in the page instead (the sidebar, Home's status
   * rail): the same element, so its contents keep their state across a
   * breakpoint change, styled by `dockedClassName` and with no dialog role.
   */
  docked?: boolean;
  dockedClassName?: string;
  children: ReactNode;
}

function drawerClassName(side: DrawerProps["side"], open: boolean, widthClass: string): string {
  const closed = side === "left" ? "-translate-x-full" : "translate-x-full";
  return [
    // z-40, under the approval toasts' z-50 on purpose (review-panel FE-6): an
    // approval waiting on the user stays in sight over an open drawer. A toast
    // is a polite live region and takes no focus, so the drawer's trap holds.
    "fixed inset-y-0 z-40 flex w-full flex-col overflow-hidden border-base-300 bg-base-200 duration-200 motion-reduce:transition-none",
    widthClass,
    side === "left" ? "left-0 md:border-r" : "right-0 md:border-l",
    // Visibility flips at once on open (so focus can land) and after the slide
    // on close; the transition list comes from the state it goes to
    open
      ? "visible translate-x-0 transition-[translate]"
      : `invisible ${closed} transition-[translate,visibility]`,
  ].join(" ");
}

/**
 * A panel that floats over the page below lg (Figma Small screens, T.2/T.3 and
 * P.2/P.3): a full-screen sheet on a phone, and from md a fixed-width drawer on
 * a backdrop that closes it when tapped. The page under it never resizes. A
 * modal dialog while open; closed, it is `invisible`, so neither Tab nor a
 * screen reader reaches it.
 *
 * Why not a native <dialog> with showModal(), as the app's other dialogs are
 * (review-panel TECH-3): a modal <dialog> renders in the browser's top layer,
 * outside the page's layout, so it can't also dock in the page from lg up.
 * The drawer has to be the same element in both, so that the Chat History
 * and the status panel inside it keep their state when the window crosses
 * lg. That leaves the focus trap and Escape to this component.
 */
export function Drawer({
  id,
  label,
  side,
  open,
  onClose,
  widthClass,
  docked = false,
  dockedClassName = "",
  children,
}: DrawerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const shown = open && !docked;
  useDrawerFocus(ref, id, shown, onClose);

  return (
    <>
      {/* No backdrop on a phone: the sheet covers everything behind it */}
      <div
        aria-hidden="true"
        data-testid={`${id}-backdrop`}
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-neutral/60 transition-opacity duration-200 motion-reduce:transition-none ${
          docked ? "hidden" : "hidden md:block"
        } ${shown ? "opacity-100" : "pointer-events-none opacity-0"}`}
      />
      <div
        ref={ref}
        id={id}
        role={docked ? "complementary" : "dialog"}
        aria-modal={docked ? undefined : "true"}
        aria-label={label}
        className={docked ? dockedClassName : drawerClassName(side, shown, widthClass)}
      >
        {children}
      </div>
    </>
  );
}
