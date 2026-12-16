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

import { useEffect, useRef, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { Button, type ButtonTooltipPlacement } from "@/components/ui/Button";

/** How long the copied or failed state shows before the button goes back to idle. */
export const COPY_FEEDBACK_MS = 2000;

type CopyState = "idle" | "copied" | "failed";

/** What the labelled size shows after a copy. */
const RESULT: Record<Exclude<CopyState, "idle">, string> = {
  copied: "Copied",
  failed: "Couldn't copy",
};

/**
 * What the status region reads out after a copy. A failed copy adds what to
 * do instead, since the copy won't work on this page (a plain-http address).
 * The labelled size still shows only "Couldn't copy".
 */
const ANNOUNCE: Record<Exclude<CopyState, "idle">, string> = {
  copied: RESULT.copied,
  failed: `${RESULT.failed}. Select the text and copy it yourself.`,
};

/** The result's ink, for the icon and, in the labelled size, the label. */
const INK: Record<Exclude<CopyState, "idle">, string> = {
  copied: "text-success-ink",
  failed: "text-error-ink",
};

interface CopyButtonCommonProps {
  /** The value written to the clipboard. */
  text: string;
  /**
   * Read after the name by screen readers only: what it copies ("JSON", a
   * key's ID). Button's srLabel, so the visible label or the tooltip always
   * starts the name (WCAG 2.5.3).
   */
  srLabel?: string;
  /**
   * Layout only (margins, positioning), on the wrapper. The wrapper carries
   * `data-state` (idle, copied or failed), so a parent that hides the button
   * can keep it shown while a result shows (`data-[state=copied]:opacity-100`).
   */
  className?: string;
}

interface LabelledCopyButtonProps extends CopyButtonCommonProps {
  /**
   * Visible text ("Copy"): gives the icon + label size. While a result shows,
   * the text reads "Copied" or "Couldn't copy", so the name becomes
   * "Copied JSON" with `srLabel` "JSON".
   */
  label: string;
  ariaLabel?: never;
  tooltip?: never;
  tooltipPlacement?: never;
}

interface IconCopyButtonProps extends CopyButtonCommonProps {
  label?: undefined;
  /**
   * The name and the tooltip ("Copy key"); with `srLabel` the name is
   * `${ariaLabel} ${srLabel}`. It stays the same after a copy: the status
   * region announces the result.
   */
  ariaLabel: string;
  /** Show `ariaLabel` as a tooltip. Default true. Pass false beside the value it copies. */
  tooltip?: boolean;
  /** Where the tooltip shows. Default top. */
  tooltipPlacement?: ButtonTooltipPlacement;
}

/** Icon-only by default; pass `label` for the icon + label size, which takes no tooltip. */
export type CopyButtonProps = LabelledCopyButtonProps | IconCopyButtonProps;

/**
 * Copies `text` to the clipboard and shows a check (or an X if the copy was
 * refused, or the clipboard is unavailable in a non-secure context) for
 * COPY_FEEDBACK_MS, then goes back to the copy icon. Icon-only by default
 * (ghost xs, with a tooltip): it shows only the check or the X, and its
 * name and tooltip stay the same. With `label`, an outlined sm button whose
 * text reads "Copied" or "Couldn't copy" for that time, which starts its name.
 * Only the labelled size shows the words; each size announces its own result, every
 * copy, through an sr-only status region.
 */
export function CopyButton({
  text,
  ariaLabel,
  srLabel,
  label,
  tooltip,
  tooltipPlacement,
  className,
}: CopyButtonProps) {
  const [state, setState] = useState<CopyState>("idle");
  // Results shown so far: keys the status text, so each result is a new node
  // the live region reads out, even when it repeats the last one
  const [shown, setShown] = useState(0);
  // Clicks so far: only the latest click's result shows, so a slow earlier
  // copy can't overwrite a later one
  const clicks = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // A copy can still be in flight when the button unmounts, so it checks
  // before it sets state or starts a timer nothing would clear.
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  // A writeText that never settles leaves the button idle with no feedback;
  // a later click still wins and drops the hung result. No timeout: the
  // browsers' clipboard calls settle in practice.
  const copy = async () => {
    const click = ++clicks.current;
    let next: CopyState = "failed";
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        next = "copied";
      }
    } catch {
      // Refused: stays failed
    }
    if (!mounted.current || click !== clicks.current) return;
    setState(next);
    setShown((count) => count + 1);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), COPY_FEEDBACK_MS);
  };

  const icon =
    state === "copied" ? (
      <Check className={INK.copied} />
    ) : state === "failed" ? (
      <X className={INK.failed} />
    ) : (
      <Copy />
    );

  return (
    <span className={className} data-state={state}>
      {label !== undefined ? (
        <Button
          outline
          size="sm"
          icon={icon}
          label={state === "idle" ? label : RESULT[state]}
          srLabel={srLabel}
          // The label takes the result's ink too (Figma CopyButton). A text
          // utility outranks DaisyUI's button color, at rest and on hover.
          // No wrap, so "Couldn't copy" stays one line in a narrow header.
          className={state === "idle" ? "whitespace-nowrap" : `whitespace-nowrap ${INK[state]}`}
          onClick={() => void copy()}
        />
      ) : (
        <Button
          variant="ghost"
          size="xs"
          icon={icon}
          ariaLabel={ariaLabel}
          srLabel={srLabel}
          tooltip={tooltip}
          tooltipPlacement={tooltipPlacement}
          onClick={() => void copy()}
        />
      )}
      <span role="status" className="sr-only">
        {state === "idle" ? "" : <span key={shown}>{ANNOUNCE[state]}</span>}
      </span>
    </span>
  );
}
