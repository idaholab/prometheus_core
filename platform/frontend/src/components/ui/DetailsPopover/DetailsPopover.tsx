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

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

/**
 * - `info`: a body and up to three label and value rows, e.g. why a job is paused.
 * - `error`: who reported it and the error message in a monospace block, e.g. why a job failed.
 */
export type DetailsPopoverContent =
  | { kind: "info"; title: string; body: string; rows?: { label: string; value: string }[] }
  | { kind: "error"; title: string; source: string; message: string; hint?: string };

interface DetailsPopoverProps {
  /** The link's text, e.g. "Details" or "View error". */
  label: string;
  content: DetailsPopoverContent;
}

/**
 * A link that opens the full explanation in place, so a one-line StatusStrip
 * stays one line and nobody leaves the page (Figma DetailsPopover 2399:1843).
 * Menu styling, 380px wide, 6px under the link and right-aligned to it.
 *
 * The link is a button with aria-expanded; the popover is a labeled dialog
 * that isn't modal. It closes on Escape, on a click outside, or on the link
 * again; Escape puts focus back on the link.
 */
export function DetailsPopover({ label, content }: DetailsPopoverProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const linkRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();
  const titleId = useId();

  // Close on a click or tap outside the link and popover
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current!.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    setOpen(false);
    linkRef.current!.focus();
  };

  return (
    <span ref={rootRef} className="relative inline-flex" onKeyDown={onKeyDown}>
      <button
        ref={linkRef}
        type="button"
        aria-expanded={open}
        aria-controls={popoverId}
        onClick={() => setOpen((was) => !was)}
        className="cursor-pointer text-xs font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {label}
      </button>
      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-labelledby={titleId}
          className="menu-panel absolute top-full right-0 z-30 mt-1.5 flex w-95 max-w-[calc(100vw-2rem)] flex-col gap-2.5 rounded-xl px-4 py-3.5 text-left"
        >
          <p id={titleId} className="m-0 text-[13px] font-semibold text-base-content">
            {content.title}
          </p>
          {content.kind === "info" ? (
            <>
              <p className="m-0 text-xs text-base-content/70">{content.body}</p>
              {content.rows && content.rows.length > 0 && (
                <dl className="m-0 flex flex-col gap-1">
                  {content.rows.map((row, i) => (
                    // Label and value share size and baseline: mono label, medium value.
                    // The value is named by its label, so "Checkpoint" reads with its value.
                    <div key={row.label} className="flex items-baseline gap-2 text-xs leading-4">
                      <dt
                        id={`${titleId}-row-${i}`}
                        className="w-21 shrink-0 font-mono text-xs leading-4 uppercase text-base-content/50"
                      >
                        {row.label}
                      </dt>
                      <dd
                        aria-labelledby={`${titleId}-row-${i}`}
                        className="m-0 text-xs leading-4 font-medium text-base-content"
                      >
                        {row.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </>
          ) : (
            <>
              <p className="m-0 font-mono text-[11px] text-base-content/70">{content.source}</p>
              <pre className="m-0 rounded-md border border-base-content/10 bg-base-300 px-3 py-2.5 font-mono text-xs whitespace-pre-wrap text-base-content">
                {content.message}
              </pre>
              {content.hint && <p className="m-0 text-xs text-base-content/50">{content.hint}</p>}
            </>
          )}
        </div>
      )}
    </span>
  );
}
