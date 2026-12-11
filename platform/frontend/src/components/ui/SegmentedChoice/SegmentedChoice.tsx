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

import { useId } from "react";

export interface SegmentedChoiceOption<T extends string = string> {
  value: T;
  label: string;
  /**
   * Colors shown as overlapping dots before the label, e.g. a theme preset's
   * primary, secondary and accent (Figma F′.4, G′.6). They're the option's own
   * content, so any CSS color. The label names the option, so screen readers
   * skip the dots.
   */
  swatches?: readonly string[];
  /**
   * Shown but can't be picked yet, e.g. a choice whose editor isn't built.
   * Say why in a note beside the group. The arrow keys skip it.
   */
  disabled?: boolean;
}

export type SegmentedChoiceVariant = "chips" | "segmented";

interface SegmentedChoiceProps<T extends string> {
  options: readonly SegmentedChoiceOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Accessible name for the group, e.g. "Preset" or "Colors for". */
  label: string;
  /**
   * - `chips`: separate bordered chips that wrap, the selected one outlined in
   *   primary, for a row of named choices such as theme presets (F′.4, G′.6).
   * - `segmented`: one compact track with the selected segment raised, for two
   *   or three short choices such as Dark | Light (G′.6).
   */
  variant?: SegmentedChoiceVariant;
  /** Layout only (margins, alignment); styling comes from `variant`. */
  className?: string;
}

const CLASSES = {
  chips: {
    group: "flex flex-wrap gap-2",
    option:
      "h-[31px] gap-2 rounded-field border px-2.5 has-checked:border-primary-mark has-checked:bg-tint-primary-strong has-checked:font-semibold not-has-checked:border-line-strong not-has-checked:bg-base-100 not-has-checked:hover:bg-fill-hover",
  },
  segmented: {
    group: "inline-flex gap-0.5 rounded-field border border-line bg-base-300 p-[3px]",
    option:
      "h-7 rounded-md border px-2.5 has-checked:border-line has-checked:bg-base-100 has-checked:font-semibold not-has-checked:border-transparent not-has-checked:text-content-muted not-has-checked:hover:text-base-content",
  },
} as const;

/**
 * Pick one option from a short row: theme presets with color dots, or a
 * compact Dark | Light switch. Props only: `value` decides the selected option
 * and `onChange` reports a pick.
 *
 * Built on native radio buttons, as the header's theme picker is, so screen
 * readers announce a radio group, only the selected option is in the Tab order,
 * and the arrow keys move the selection. The selected option is marked by its
 * outline or raised fill and by bolder text, not by color alone.
 */
export function SegmentedChoice<T extends string>({
  options,
  value,
  onChange,
  label,
  variant = "chips",
  className = "",
}: SegmentedChoiceProps<T>) {
  const name = useId();
  const classes = CLASSES[variant];
  return (
    <div role="radiogroup" aria-label={label} className={`${classes.group} ${className}`}>
      {options.map((option) => (
        <label
          key={option.value}
          className={`flex shrink-0 cursor-pointer items-center has-disabled:cursor-not-allowed has-disabled:text-content-subtle whitespace-nowrap text-[13px] font-medium leading-[17px] text-base-content transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary-mark ${classes.option}`}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            disabled={option.disabled}
            onChange={() => onChange(option.value)}
            className="sr-only"
          />
          {option.swatches && option.swatches.length > 0 && (
            <span aria-hidden="true" data-testid="swatches" className="flex">
              {option.swatches.map((color, index) => (
                <span
                  key={index}
                  className="-ml-1 size-3.5 rounded-full first:ml-0"
                  style={{ backgroundColor: color }}
                />
              ))}
            </span>
          )}
          {option.label}
        </label>
      ))}
    </div>
  );
}
