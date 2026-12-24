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

import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { buttonClassName, type ButtonStyle } from "@/components/ui/Button";

export interface MenuItem {
  kind?: "item";
  label: string;
  /** Decorative, before the label; its color is the caller's. */
  icon?: ReactNode;
  /** Beside the label at the end of the row, e.g. a version: read out with the label. */
  hint?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
}

/** A labeled run of items, e.g. "Use a workflow" and the workflows under it. */
export interface MenuGroup {
  kind: "group";
  label: string;
  icon?: ReactNode;
  /** At the end of the heading, e.g. the keyboard shortcut that opens the same choice. */
  hint?: ReactNode;
  items: MenuItem[];
  /** A line under the heading instead of more items, e.g. "Loading workflows..."; read out as it changes. */
  status?: string;
}

export type MenuEntry = MenuItem | MenuGroup | { kind: "divider" };

interface MenuButtonProps extends Omit<ButtonStyle, "active" | "wide"> {
  /** The button's accessible name, e.g. "Add"; also the menu's unless `menuLabel` is set. */
  ariaLabel: string;
  icon: ReactNode;
  entries: MenuEntry[];
  menuLabel?: string;
  disabled?: boolean;
  /** Called as the menu opens, e.g. to start loading what it lists. */
  onOpen?: () => void;
  /** Layout only (margins, positioning); styling comes from the props above. */
  className?: string;
}

/**
 * An icon button that opens a menu of items, groups of items and dividers,
 * e.g. the chat composer's add button with "Attach files" and "Use a
 * workflow" (Figma B′.11).
 *
 * Follows the WAI-ARIA menu button pattern, as SplitButton's menu does: the
 * menu takes focus on its first enabled item; Up/Down/Home/End move between
 * the enabled items, across groups; Enter or Space picks one; Escape closes it
 * and returns focus to the button; Tab or a click outside closes it. It opens
 * below the button, or above it when there's no room below.
 */
export function MenuButton({
  ariaLabel,
  icon,
  entries,
  menuLabel,
  disabled = false,
  onOpen,
  className = "",
  ...style
}: MenuButtonProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [placement, setPlacement] = useState({ up: false, start: false });
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  // Every item in order, so keys move across groups; and the ones they land on
  const items = entries.flatMap((entry) =>
    entry.kind === "group" ? entry.items : entry.kind === "divider" ? [] : [entry],
  );
  const enabled = items.flatMap((item, i) => (item.disabled ? [] : [i]));
  const statuses = entries.flatMap((entry) => (entry.kind === "group" && entry.status ? [entry.status] : []));

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  const openAt = (index: number) => {
    setActive(index);
    setOpen(true);
    onOpen?.();
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !rootRef.current || !menuRef.current) return;
    const root = rootRef.current.getBoundingClientRect();
    const menu = menuRef.current.getBoundingClientRect();
    setPlacement({
      up: root.bottom + menu.height > window.innerHeight && root.top > menu.height,
      start: root.left + menu.width > window.innerWidth,
    });
  }, [open]);

  // Focus follows the active item; with no item, the menu itself takes it
  useEffect(() => {
    if (open) (itemRefs.current[active] ?? menuRef.current)?.focus();
  }, [open, active]);

  const move = (step: 1 | -1) => {
    if (enabled.length === 0) return;
    const at = enabled.indexOf(active);
    const next =
      at === -1 ? (step === 1 ? 0 : enabled.length - 1) : (at + step + enabled.length) % enabled.length;
    setActive(enabled[next]);
  };

  const pick = (item: MenuItem) => {
    if (item.disabled) return;
    close(true);
    item.onSelect();
  };

  const onButtonKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openAt(event.key === "ArrowDown" ? (enabled[0] ?? 0) : (enabled[enabled.length - 1] ?? 0));
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowDown: () => move(1),
      ArrowUp: () => move(-1),
      Home: () => enabled.length && setActive(enabled[0]),
      End: () => enabled.length && setActive(enabled[enabled.length - 1]),
      Escape: () => close(true),
    };
    if (event.key === "Tab") {
      close(false);
      return;
    }
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  /** A group's items are indented to its label, past the heading's icon (B′.11). */
  const item = (entry: MenuItem, inGroup = false) => {
    const i = items.indexOf(entry);
    return (
      <li key={`${i}-${entry.label}`} role="none" className={entry.disabled ? "menu-disabled" : undefined}>
        <button
          ref={(element) => {
            itemRefs.current[i] = element;
          }}
          type="button"
          role="menuitem"
          tabIndex={i === active ? 0 : -1}
          aria-disabled={entry.disabled || undefined}
          onClick={() => pick(entry)}
          onMouseEnter={() => !entry.disabled && setActive(i)}
          // As SplitButton's options: the sidebar's active-item tint, with
          // base-content text and ring, which pass AA on both themes
          className={[
            "flex items-center gap-2 whitespace-nowrap",
            inGroup ? "ps-9" : "",
            "focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-base-content",
            // A disabled item keeps DaisyUI's menu-disabled text and gets no fill
            entry.disabled
              ? "focus-visible:bg-transparent"
              : "hover:bg-tint-primary-strong hover:text-base-content focus-visible:bg-tint-primary-strong focus-visible:text-base-content",
          ].join(" ")}
        >
          {entry.icon && (
            <span aria-hidden className="flex shrink-0 [&>svg]:size-4">
              {entry.icon}
            </span>
          )}
          <span className="min-w-0 max-w-64 truncate">{entry.label}</span>
          {entry.hint && <span className="ms-auto ps-4 text-xs text-content-subtle">{entry.hint}</span>}
        </button>
      </li>
    );
  };

  const label = menuLabel ?? ariaLabel;
  return (
    <div ref={rootRef} className={`relative inline-flex ${className}`.trim()}>
      <button
        ref={buttonRef}
        type="button"
        className={buttonClassName({ ...style, active: open }, { shape: "btn-circle" })}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        onClick={() => (open ? close(true) : openAt(enabled[0] ?? 0))}
        onKeyDown={onButtonKeyDown}
      >
        {icon}
      </button>
      {/* Always there, empty while the menu is closed, so a screen reader reads out a
          group's status when the menu opens with it and as it changes */}
      <span role="status" className="sr-only">
        {open ? statuses.join(" ") : ""}
      </span>
      {open && (
        <ul
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          tabIndex={-1}
          onKeyDown={onMenuKeyDown}
          className={[
            "menu menu-panel absolute z-20 w-max min-w-64 max-w-[calc(100vw-2rem)] p-1",
            placement.up ? "bottom-full mb-1" : "top-full mt-1",
            placement.start ? "right-0" : "left-0",
          ].join(" ")}
        >
          {entries.map((entry, n) => {
            if (entry.kind === "divider") {
              return <li key={`divider-${n}`} role="separator" className="my-1 border-t border-line" />;
            }
            if (entry.kind !== "group") return item(entry);
            const headingId = `${menuId}-group-${n}`;
            return (
              <Fragment key={`group-${n}`}>
                <li role="none" className="flex">
                  {/* The group is named by its label alone; the hint sits beside it */}
                  <span className="flex cursor-default items-center gap-2 px-3 py-1.5 text-sm text-base-content hover:bg-transparent">
                    {entry.icon && (
                      <span aria-hidden className="flex shrink-0 [&>svg]:size-4">
                        {entry.icon}
                      </span>
                    )}
                    <span id={headingId}>{entry.label}</span>
                    {entry.hint && <span className="ms-auto ps-4">{entry.hint}</span>}
                  </span>
                </li>
                <li role="none">
                  <ul role="group" aria-labelledby={headingId} className="m-0 p-0 before:hidden">
                    {entry.items.map((groupItem) => item(groupItem, true))}
                    {entry.status && (
                      // A menu holds items only, so the status is a disabled one the keys
                      // skip; the live region beside the menu reads it out as it changes
                      <li role="none" className="menu-disabled">
                        <span
                          role="menuitem"
                          aria-disabled
                          tabIndex={-1}
                          className="cursor-default ps-9 text-sm text-content-subtle"
                        >
                          {entry.status}
                        </span>
                      </li>
                    )}
                  </ul>
                </li>
              </Fragment>
            );
          })}
        </ul>
      )}
    </div>
  );
}
