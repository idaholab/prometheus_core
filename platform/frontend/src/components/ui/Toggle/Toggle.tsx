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

import type { InputHTMLAttributes, Ref } from "react";

export type ToggleProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "role" | "className"> & {
  /**
   * What the switch turns on, e.g. "Linked". Shown beside the switch unless
   * `hideLabel` is set. Leave it out only when a `<label htmlFor>` elsewhere
   * names the switch, or pass `aria-label`.
   */
  label?: string;
  /** Names the switch for screen readers without showing the label, for a row
   * that already says what it is (a source card's name). */
  hideLabel?: boolean;
  /** Layout only (margins, alignment); styling is fixed. */
  className?: string;
  ref?: Ref<HTMLInputElement>;
};

/* DaisyUI's toggle at the Figma size: a 20px-tall track, which DaisyUI makes
 * 36px wide, with a 16px thumb 2px in (1px border plus 1px padding). The
 * thumb is drawn in the text color.
 * - Off: a solid neutral track with a neutral-content thumb (Figma's gray
 *   track and light thumb), a pair that reads in both themes.
 * - On: a primary-mark track (3:1 on every surface) with a base-100 thumb.
 * - Disabled: DaisyUI's fade. The thumb stays filled, as in Figma, where
 *   DaisyUI would hollow it out.
 * DaisyUI draws the focus ring in the thumb's color, so it's set to
 * primary-mark, which shows on the page in either state. */
const SWITCH_CLASSES =
  "toggle [--size:1.25rem] [--toggle-p:1px] border-neutral bg-neutral text-neutral-content " +
  "checked:border-primary-mark checked:bg-primary-mark checked:text-base-100 " +
  "focus-visible:outline-primary-mark disabled:before:bg-current";

/**
 * An on/off switch for a setting that takes effect right away. For a choice
 * in a form that's saved later, use a checkbox. A native checkbox with
 * `role="switch"`, so the keyboard (Space) and screen readers work as people
 * expect; every native input prop and a ref pass through to it.
 */
export function Toggle({ label, hideLabel = false, className = "", ref, ...input }: ToggleProps) {
  if (!label || hideLabel) {
    return (
      <input
        ref={ref}
        type="checkbox"
        role="switch"
        aria-label={label}
        className={`${SWITCH_CLASSES} ${className}`}
        {...input}
      />
    );
  }
  return (
    <label
      className={`inline-flex cursor-pointer items-center gap-2 has-disabled:cursor-not-allowed ${className}`}
    >
      <input ref={ref} type="checkbox" role="switch" className={SWITCH_CLASSES} {...input} />
      <span className="text-[13px] leading-[17px] text-base-content">{label}</span>
    </label>
  );
}
