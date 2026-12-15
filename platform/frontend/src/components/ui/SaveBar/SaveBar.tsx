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

import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  /**
   * `saving` while the save is in flight, `failed` if it didn't go through.
   * A save that went through needs no status: clear `changedFields` (after
   * `saving`, or right away in `onSave` for a save that doesn't wait) and the
   * bar says "Changes saved" for a moment before it hides. `status` may go
   * back to `idle` before the fields clear (a mutation that finishes before
   * the refetch); the bar stays busy until they do, for up to
   * `SETTLE_TIMEOUT_MS`. If they still haven't cleared by then (the refetch
   * failed, or the server stored a different value), Save and Discard changes
   * come back so the user can try again or discard. Fields that clear after
   * that, with no change on the page or discard in between, still say
   * "Changes saved".
   */
  status?: SaveBarStatus;
  /**
   * Why the last Save was turned away, e.g. "Fix the Theme colors to save."
   * Shown in place of the changed fields, in the error color, and announced.
   * Leave it out once the reason is fixed. A failed save's message wins.
   */
  problem?: string;
  /** Layout only (margins). */
  className?: string;
}

const FAILED_MESSAGE = "Couldn't save. Your changes are still here.";
const SAVED_MESSAGE = "Changes saved";
/** How long "Changes saved" shows before the bar hides. */
export const SAVED_DURATION_MS = 1500;
/** How long a save that reported `idle` waits for its changed fields to clear
 * before Save comes back. A refetch normally lands well inside this. */
export const SETTLE_TIMEOUT_MS = 3000;

/**
 * What counts as a page control: a click on one outside the bar is a change. Fields, labels and
 * links are left out, since what they change fires `input` and a click that only focuses is none.
 */
const PAGE_CONTROL = "button, [role='button'], [role='option']";

/** Focuses an element, and says whether it took focus (a hidden one can't). */
function tryFocus(element: HTMLElement) {
  element.focus();
  return document.activeElement === element;
}

/**
 * Where focus goes when the bar hides after a save: back to what had it
 * before the bar (the last field edited, say). If that's gone or can't take
 * focus, it goes to the page title, the first h1 that can take focus, which
 * in the app is the header's. An h1 in a hidden pane, such as a chat heading
 * in the Home pane kept mounted behind other pages, can't take focus, so
 * it's skipped.
 */
function returnFocus(to: HTMLElement | null) {
  if (to?.isConnected && tryFocus(to)) return;
  for (const heading of document.querySelectorAll<HTMLElement>("h1")) {
    // Focusable from script only, so the heading doesn't become a tab stop.
    // Only for this one focus: the heading is put back as it was afterwards.
    const added = !heading.hasAttribute("tabindex");
    if (added) heading.tabIndex = -1;
    if (tryFocus(heading)) {
      if (added) heading.addEventListener("blur", () => heading.removeAttribute("tabindex"), { once: true });
      return;
    }
    if (added) heading.removeAttribute("tabindex");
  }
}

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
 * A Save the page turned away (a field is wrong) can say why with `problem`.
 * A save that went through (`changedFields` cleared after `saving`, or by
 * `onSave` itself) shows
 * "Changes saved", without buttons, for SAVED_DURATION_MS, then the bar hides
 * and focus that was in it goes back to where it was before the bar. A save
 * stays in flight from `saving` until the fields clear, even if `status` is
 * `idle` in between, and the bar stays busy for it, for up to
 * SETTLE_TIMEOUT_MS. A failed save, a change anywhere on the page (an
 * `input` event, a file dropped, or a click on a control outside the bar),
 * Discard changes or a different set of changed fields ends it, since that's
 * a new change. The
 * wait running out gives Save back, but fields that clear after it still say
 * "Changes saved".
 *
 * Actions on one item (deleting a row, sending a test email) stay with that
 * item, not here. Pair it with useLeaveGuard (@/lib/useLeaveGuard) so leaving asks first.
 */
export function SaveBar({
  changedFields,
  onDiscard,
  onSave,
  status: given = "idle",
  problem,
  className = "",
}: SaveBarProps) {
  const dirty = changedFields.length > 0;
  const fields = changedFields.join("\n");
  const bar = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLSpanElement>(null);

  // A save is in flight from `saving` until the changes clear. A page whose
  // save call settles before its data refetches renders `idle` with the old
  // fields in between, and that's still the same save. Set while rendering,
  // so the bar never unmounts in between.
  const [pending, setPending] = useState(given === "saving");
  // The save hasn't been confirmed or ended yet. Unlike `pending`, the
  // SETTLE_TIMEOUT_MS wait doesn't end it: that only gives Save back. Fields
  // that clear later are still this save going through. Only a change on the
  // page, Discard changes, a different set of fields or a failed save end it.
  const [awaiting, setAwaiting] = useState(given === "saving");
  // A save went through when the changes clear while it's in flight. The bar
  // stays for a moment to say so, rather than vanishing with focus in it.
  const [saved, setSaved] = useState(false);
  // Save was just pressed. A page whose save doesn't wait clears the fields
  // in the same update, and that's a save that went through, not a discard.
  // Lasts one render: a Save the page turned away leaves the fields as they were.
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    // Cleared after the render commits, so the press lasts exactly one render
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (pressed) setPressed(false);
  }, [pressed]);
  const [last, setLast] = useState({ status: given, fields });
  if (last.status !== given || last.fields !== fields) {
    setLast({ status: given, fields });
    const inFlight =
      given === "saving" ||
      (given === "idle" && (pending || awaiting) && (!dirty || fields === last.fields)) ||
      (pressed && !dirty);
    if (inFlight && !dirty && last.fields !== "") {
      setPending(false);
      setAwaiting(false);
      setSaved(true);
    } else {
      // Once the wait has run out, the bar stays not busy for the same save
      setPending(inFlight && (pending || pressed || given !== "idle"));
      setAwaiting(inFlight);
      if (dirty) setSaved(false);
    }
  }
  // While in flight the bar reads as saving, whatever the page passes
  const status = pending && given === "idle" ? "saving" : given;
  const failed = status === "failed";
  const saving = status === "saving";

  // A change on the page while waiting for the fields to clear is a new
  // change, so the save is no longer in flight and Save comes back. That's an
  // `input` event (typing), a file dropped, or a click on a control outside
  // the bar, such as a button that puts a field back to its saved value,
  // which fires no `input`. Otherwise fields that a button cleared would be
  // reported as saved.
  // Waiting too long gives Save back too: fields that never clear (a refetch
  // that failed, or a value the server stored differently) mustn't leave the
  // bar busy. But the save isn't forgotten, so fields that clear after the
  // wait still say "Changes saved".
  const ended = () => {
    setPending(false);
    setAwaiting(false);
  };
  useEffect(() => {
    if (!(pending || awaiting) || given !== "idle") return;
    const clicked = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(PAGE_CONTROL) && !bar.current?.contains(target)) ended();
    };
    document.addEventListener("input", ended);
    document.addEventListener("drop", ended);
    document.addEventListener("click", clicked);
    const timeout = pending ? setTimeout(() => setPending(false), SETTLE_TIMEOUT_MS) : undefined;
    return () => {
      document.removeEventListener("input", ended);
      document.removeEventListener("drop", ended);
      document.removeEventListener("click", clicked);
      clearTimeout(timeout);
    };
  }, [pending, awaiting, given]);

  // The last thing focused outside the bar, to go back to once it hides
  const returnTo = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const remember = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && !bar.current?.contains(event.target)) {
        returnTo.current = event.target;
      }
    };
    document.addEventListener("focusin", remember);
    return () => document.removeEventListener("focusin", remember);
  }, []);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => {
      const active = document.activeElement;
      if (active === document.body || bar.current?.contains(active)) returnFocus(returnTo.current);
      setSaved(false);
    }, SAVED_DURATION_MS);
    return () => clearTimeout(timer);
  }, [saved]);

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

  // A save that failed, or a Save turned away: either way the bar says why in
  // the error color. A save in flight or just saved wins over a problem, as
  // there's nothing to fix then.
  const message = failed ? FAILED_MESSAGE : status === "idle" ? problem : undefined;

  return (
    <>
      {/* Always in the page, so screen readers announce its text when the bar appears */}
      <p role="status" className="sr-only">
        {saved ? SAVED_MESSAGE : dirty ? (message ?? ANNOUNCEMENT[status]) : ""}
      </p>
      {(dirty || saved) && (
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
            className={`size-2 shrink-0 rounded-full ${
              saved ? "bg-success-mark" : message ? "bg-error-mark" : "bg-warning-mark"
            }`}
          />
          <p
            className={`m-0 min-w-0 flex-1 text-[13px] leading-[17px] ${
              saved
                ? "font-medium text-success-ink"
                : message
                  ? "text-error-ink"
                  : "font-medium text-base-content"
            }`}
          >
            {saved ? SAVED_MESSAGE : (message ?? `Unsaved changes · ${changedFields.join(", ")}`)}
          </p>
          {/* No buttons once saved, so nothing can be pressed twice */}
          {!saved && (
            <div className="flex shrink-0 gap-2">
              <Button
                label="Discard changes"
                variant="ghost"
                onClick={() => {
                  // Fields cleared by a discard aren't a save going through
                  ended();
                  onDiscard();
                }}
                disabled={saving}
              />
              {/* A wrapper for the ref, since Button doesn't pass one through */}
              <span ref={primary} className="contents">
                <Button
                  label={failed ? "Try again" : saving ? "Saving…" : "Save"}
                  variant="primary"
                  onClick={() => {
                    setPressed(true);
                    onSave();
                  }}
                  loading={saving}
                />
              </span>
            </div>
          )}
        </div>
      )}
    </>
  );
}
