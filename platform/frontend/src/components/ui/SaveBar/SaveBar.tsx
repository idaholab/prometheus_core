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

import { useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/Button";

export type SaveBarStatus = "idle" | "saving" | "failed";

export interface SaveBarProps {
  /**
   * Names of the fields changed since the last save, as their labels read on
   * the page ("Org logo"). The bar shows only while this has any.
   */
  changedFields: string[];
  /** Puts every field back to its saved value. */
  onDiscard: () => void;
  /** Saves every change. Try again, after a failed save, calls it too. */
  onSave: () => void;
  /** `saving` while the save is in flight, `failed` if it didn't go through. */
  status?: SaveBarStatus;
  /** Layout only (margins). */
  className?: string;
}

const FAILED_MESSAGE = "Couldn't save. Your changes are still here.";

/** What the status region reads out, so the bar is announced when it appears. */
const ANNOUNCEMENT: Record<SaveBarStatus, string> = {
  idle: "Unsaved changes",
  saving: "Saving changes",
  failed: FAILED_MESSAGE,
};

/**
 * The one save bar a settings page has (Figma SaveBar, Components page):
 * "Unsaved changes · <fields>" on the left, Discard changes and Save on the
 * right. Put it last in the page's scrolling content area: it sticks to the
 * bottom of that area and takes up its own space, so it never covers the last
 * field. It shows only while `changedFields` has any. A failed save keeps the
 * changes and offers Try again, and focus that was in the bar moves to it.
 *
 * Actions on one item (deleting a row, sending a test email) stay with that
 * item, not here. Pair it with useUnsavedChangesGuard so leaving asks first.
 */
export function SaveBar({ changedFields, onDiscard, onSave, status = "idle", className = "" }: SaveBarProps) {
  const dirty = changedFields.length > 0;
  const failed = status === "failed";
  const saving = status === "saving";
  const bar = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLSpanElement>(null);

  // Save and Discard changes are disabled while saving, which would drop the
  // focus of a keyboard user who pressed Save to the top of the page. So while
  // saving, focus that was in the bar waits on the bar itself, and when the
  // save fails it lands on Try again. Focus the user moved elsewhere (back to
  // a field, say) is left alone, and only a save that just failed moves it.
  // A layout effect, so it runs before the browser moves focus off the
  // disabled button.
  const previous = useRef(status);
  useLayoutEffect(() => {
    const wasSaving = previous.current === "saving";
    previous.current = status;
    const active = document.activeElement;
    const inBar = !!bar.current?.contains(active);
    if (status === "saving" && inBar) bar.current?.focus();
    if (status === "failed" && wasSaving && (inBar || active === document.body)) {
      primary.current?.querySelector("button")?.focus();
    }
  }, [status]);

  return (
    <>
      {/* Always in the page, so screen readers announce its text when the bar appears */}
      <p role="status" className="sr-only">
        {dirty ? ANNOUNCEMENT[status] : ""}
      </p>
      {dirty && (
        <div
          ref={bar}
          // Holds focus while the buttons are disabled for saving; not a tab stop
          tabIndex={-1}
          role="region"
          aria-label="Save changes"
          className={`sticky bottom-0 z-10 flex flex-wrap items-center gap-2 border-t border-line bg-base-200 px-5 py-3 shadow-dock outline-none ${className}`}
        >
          <span
            aria-hidden
            className={`size-2 shrink-0 rounded-full ${failed ? "bg-error-mark" : "bg-warning-mark"}`}
          />
          <p
            className={`m-0 min-w-0 flex-1 text-[13px] leading-[17px] ${
              failed ? "text-error-text" : "font-medium text-base-content"
            }`}
          >
            {failed ? FAILED_MESSAGE : `Unsaved changes · ${changedFields.join(", ")}`}
          </p>
          <div className="flex shrink-0 gap-2">
            <Button label="Discard changes" variant="ghost" onClick={onDiscard} disabled={saving} />
            {/* A wrapper for the ref, since Button doesn't pass one through */}
            <span ref={primary} className="contents">
              <Button
                label={failed ? "Try again" : saving ? "Saving…" : "Save"}
                variant="primary"
                onClick={onSave}
                loading={saving}
              />
            </span>
          </div>
        </div>
      )}
    </>
  );
}
