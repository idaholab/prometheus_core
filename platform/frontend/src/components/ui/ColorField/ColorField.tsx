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

import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { parseHex } from "./parseHex";

interface ColorFieldProps {
  /** What the color is for, e.g. "Primary" or "Page". */
  label: string;
  /** The current color as "#RRGGBB". */
  value: string;
  /** Called with a valid "#RRGGBB" as soon as one is picked or typed. */
  onChange: (value: string) => void;
  /**
   * - `row`: swatch, label and hex on one line, for the brand colors.
   * - `tile`: swatch on top, label and hex under it, for the base colors.
   */
  layout?: "row" | "tile";
  /** One line under a row explaining where the color is used. */
  description?: string;
  /** Shown but can't be changed, e.g. a base color while Linked is on. */
  disabled?: boolean;
}

const ERROR_TEXT = "Enter six hex digits, like #0E7490.";

/**
 * A color swatch with its label and hex value (Figma G′.6 Theme card). The
 * hex is always shown as text, so the swatch isn't the only way to read it.
 * Clicking it opens a small panel with the browser's color picker and a hex
 * field. A valid hex applies as it's typed; an invalid one shows an error
 * when the field is left or Enter is pressed, and isn't applied.
 *
 * The trigger is a button with aria-expanded; the panel is a labeled dialog
 * that isn't modal. It closes on Escape, a click outside, focus moving out
 * (Tab), or the trigger again; Escape puts focus back on the trigger.
 */
export function ColorField({
  label,
  value,
  onChange,
  layout = "row",
  description,
  disabled = false,
}: ColorFieldProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [showError, setShowError] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const hexRef = useRef<HTMLInputElement>(null);
  const panelId = useId();
  const hexId = useId();
  const errorId = useId();
  const descriptionId = useId();

  const display = value.toUpperCase();

  // Close on a click or tap outside the trigger and panel
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current!.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // Close if it turns disabled while open (e.g. Linked switched on), so the
  // panel can't edit a color that's now set for you. Set during render, so the
  // panel never shows for a disabled field
  if (disabled && open) setOpen(false);

  // Follow a value changed from elsewhere while open (e.g. a preset), unless
  // the hex field has focus, where that would overwrite what's being typed
  useEffect(() => {
    if (document.activeElement === hexRef.current) return;
    setDraft(display);
    setShowError(false);
  }, [display]);

  // Focus the hex field when the panel opens, so typing starts right away
  useEffect(() => {
    if (open) hexRef.current!.focus();
  }, [open]);

  const toggle = () => {
    if (!open) {
      // Each opening starts from the current color, dropping any invalid draft
      setDraft(display);
      setShowError(false);
    }
    setOpen(!open);
  };

  // Close when focus moves out, e.g. Tab past the hex field. A null target
  // (a click on plain panel space) stays open; outside clicks close above.
  const onBlur = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null;
    if (open && next && !rootRef.current!.contains(next)) setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    setOpen(false);
    triggerRef.current!.focus();
  };

  const typeHex = (text: string) => {
    setDraft(text);
    const hex = parseHex(text);
    if (hex) {
      setShowError(false);
      onChange(hex);
    }
  };

  const commitHex = () => setShowError(parseHex(draft) === null);

  const pick = (picked: string) => {
    const hex = picked.toUpperCase();
    setDraft(hex);
    setShowError(false);
    onChange(hex);
  };

  const tile = layout === "tile";
  // Disabled labels step back, still at 4.5:1
  const labelColor = disabled ? "text-content-muted" : "text-base-content";
  // Disabled reads as "set for you": a dashed, fainter outline, as in Figma
  const outline = disabled ? "border-dashed border-line" : "border-line-strong cursor-pointer";

  return (
    <div
      ref={rootRef}
      className={`relative flex min-w-0 flex-col gap-1 ${tile ? "flex-1" : "w-full"}`}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    >
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-describedby={description ? descriptionId : undefined}
        onClick={toggle}
        className={`flex w-full min-w-0 rounded-md border bg-base-100 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark ${outline} ${
          tile ? "flex-col gap-1.5 p-2" : "items-center gap-2.5 py-1.5 ps-1.5 pe-3"
        }`}
      >
        <span
          aria-hidden="true"
          data-testid="swatch"
          className={`shrink-0 rounded border border-line-strong ${tile ? "h-7 w-full" : "size-6"}`}
          style={{ backgroundColor: display }}
        />
        {tile ? (
          <span className="flex w-full items-baseline justify-between gap-1 whitespace-nowrap">
            <span className={`text-xs leading-4 font-medium ${labelColor}`}>{label}</span>
            {/* The tile drops the "#" to fit, as in Figma */}
            <span className="font-mono text-[11px] leading-3.5 text-content-subtle">{display.slice(1)}</span>
          </span>
        ) : (
          <>
            <span className={`min-w-0 flex-1 text-[13px] leading-[17px] font-medium ${labelColor}`}>
              {label}
            </span>
            <span className="shrink-0 font-mono text-xs leading-4 text-content-muted">{display}</span>
          </>
        )}
      </button>
      {description && (
        <p id={descriptionId} className="m-0 text-[11px] leading-3.5 text-content-subtle">
          {description}
        </p>
      )}
      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label={`${label} color`}
          className="menu-panel absolute top-full left-0 z-30 mt-1.5 flex w-64 max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-xl p-3"
        >
          <div className="flex items-end gap-2">
            <input
              type="color"
              aria-label={`Pick ${label}`}
              value={display.toLowerCase()}
              onChange={(event) => pick(event.target.value)}
              className="h-8 w-10 shrink-0 cursor-pointer rounded-md border border-line-strong bg-base-100 p-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-mark"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <label htmlFor={hexId} className="text-xs leading-4 font-medium text-base-content">
                Hex value
              </label>
              <input
                ref={hexRef}
                id={hexId}
                type="text"
                spellCheck={false}
                autoComplete="off"
                value={draft}
                aria-invalid={showError}
                aria-describedby={showError ? errorId : undefined}
                onChange={(event) => typeHex(event.target.value)}
                onBlur={commitHex}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    commitHex();
                  }
                }}
                className={`input input-sm w-full font-mono ${showError ? "input-error" : ""}`}
              />
            </div>
          </div>
          {showError && (
            <p id={errorId} role="alert" className="m-0 text-xs leading-4 text-error-ink">
              {ERROR_TEXT}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
