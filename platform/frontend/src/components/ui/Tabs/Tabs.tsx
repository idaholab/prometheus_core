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

import { Fragment, useId, useRef, type KeyboardEvent } from "react";

export interface Tab<T extends string = string> {
  id: T;
  label: string;
  /** A count beside the label, e.g. how many jobs the tab holds (Figma J.1). */
  count?: number;
  /**
   * Starts a group: a thin rule and this small-caps label are drawn before the
   * tab, e.g. "Platform" in Org settings (Figma F′.4). Every tab from here to
   * the next divider is described by the label, so a screen reader hears the
   * group too. Pass ordinary text; CSS shows it in capitals.
   */
  divider?: string;
}

interface TabsProps<T extends string> {
  tabs: Tab<T>[];
  selected: T;
  onChange: (id: T) => void;
  /** Accessible name for the tab list, e.g. "Checkpoint details". */
  label: string;
  /** id of the tabpanel the tabs control. */
  panelId?: string;
  /**
   * - `underline`: tabs on a faint full-width rule, the selected one underlined
   *   in primary (Figma E.1).
   * - `pill`: no rule, the selected tab filled, for a toolbar, e.g. the
   *   Builder's Canvas and History (PPLT-409 D.2a to D.2c).
   */
  variant?: "underline" | "pill";
  /** Layout only (margins, alignment); styling comes from `variant`. */
  className?: string;
}

const TAB_CLASSES = {
  underline: {
    // The ring sits 4px off the label so it doesn't hug the text, and rounds only
    // while it shows, so the underline's ends stay square.
    tab: "border-b-2 pb-2.5 pt-1 focus-visible:rounded-md focus-visible:outline-offset-4",
    selected: "border-primary-mark font-medium text-base-content",
    unselected: "border-transparent text-content-subtle hover:text-base-content",
    // Level with the labels, which sit above the underline's padding
    divider: "pb-1.5",
  },
  pill: {
    tab: "rounded-md px-3 py-1.5 focus-visible:outline-offset-2",
    selected: "bg-fill-selected font-medium text-base-content",
    unselected: "text-content-subtle hover:bg-fill-hover hover:text-base-content",
    divider: "px-1",
  },
} as const;

/**
 * Tab row, underlined (Figma E.1) or as pills (PPLT-409 D.2a). Props only: `selected` decides the active tab and
 * `onChange` reports a click or arrow key. The caller renders the panel.
 *
 * Follows the WAI-ARIA tabs pattern: only the selected tab is in the Tab order,
 * and Left/Right/Home/End move between tabs. When the tabs don't fit, the row
 * scrolls sideways rather than widening the page.
 */
export function Tabs<T extends string>({
  tabs,
  selected,
  onChange,
  label,
  panelId,
  variant = "underline",
  className = "",
}: TabsProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const classes = TAB_CLASSES[variant];
  const idPrefix = useId();
  // The id of the divider each tab sits under (its own or the last one before
  // it), or undefined before the first divider.
  const groups: (string | undefined)[] = [];
  tabs.forEach((tab, index) => {
    groups.push(tab.divider !== undefined ? `${idPrefix}-divider-${index}` : groups[index - 1]);
  });

  const handleKeyDown = (event: KeyboardEvent, index: number) => {
    const last = tabs.length - 1;
    const next =
      event.key === "ArrowRight"
        ? index === last
          ? 0
          : index + 1
        : event.key === "ArrowLeft"
          ? index === 0
            ? last
            : index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    refs.current[next]?.focus();
    onChange(tabs[next].id);
  };

  // The rule is a positioned pseudo-element on the wrapper; the scroller is
  // positioned too and comes later, so the selected tab's underline paints over it.
  const rule =
    variant === "underline"
      ? "before:absolute before:inset-x-0 before:bottom-0 before:h-px before:bg-line"
      : "";
  return (
    <div className={`relative flow-root min-w-0 ${rule} ${className}`}>
      <div
        role="tablist"
        aria-label={label}
        // The scroller clips, so -m/p gives the focus ring room without moving the
        // tabs. flow-root on the wrapper keeps the margins from collapsing through it.
        className={`relative -m-1.5 flex overflow-x-auto p-1.5 ${variant === "underline" ? "gap-6" : "gap-1"}`}
      >
        {tabs.map((tab, index) => {
          const isSelected = tab.id === selected;
          const dividerId = groups[index];
          return (
            <Fragment key={tab.id}>
              {tab.divider !== undefined && (
                // Only tabs belong in a tab list, so the divider is hidden from
                // it; the tabs in its group name it with aria-describedby instead.
                <span aria-hidden="true" className={`flex shrink-0 items-center gap-2 ${classes.divider}`}>
                  <span className="h-4.5 w-px bg-line-strong" />
                  <span
                    id={dividerId}
                    className="whitespace-nowrap text-[10px] font-semibold uppercase leading-[13px] tracking-[1.5px] text-content-muted"
                  >
                    {tab.divider}
                  </span>
                </span>
              )}
              <button
                ref={(el) => {
                  refs.current[index] = el;
                }}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={panelId}
                aria-describedby={dividerId}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => onChange(tab.id)}
                onKeyDown={(event) => handleKeyDown(event, index)}
                className={`shrink-0 cursor-pointer whitespace-nowrap text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-primary-mark ${classes.tab} ${
                  isSelected ? classes.selected : classes.unselected
                }`}
              >
                {tab.label}
                {tab.count !== undefined && (
                  // A badge after the label, tinted primary on the selected tab (Figma J.1).
                  // The accessible name reads "Active 4" from the text, so no extra label.
                  <span
                    className={`ml-1.5 inline-block rounded-full px-1.5 py-px font-mono text-[11px] leading-3.5 ${
                      isSelected
                        ? "bg-tint-primary-strong text-base-content"
                        : "bg-base-300 text-content-muted"
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
