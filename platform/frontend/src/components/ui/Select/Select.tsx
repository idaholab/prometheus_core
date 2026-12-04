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

import type { ReactNode } from "react";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
}

interface SelectProps<T extends string> {
  options: readonly SelectOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Accessible name, e.g. "Date range". The control shows only the chosen option. */
  label: string;
  /** Decorative icon before the chosen option, e.g. a calendar (Figma J.1). */
  icon?: ReactNode;
  /** Layout only (width, margins); styling is fixed. */
  className?: string;
}

/**
 * A native select in DaisyUI's `select` wrapper, the small size so it lines up
 * with SearchInput: an optional icon, the chosen option and DaisyUI's chevron.
 * Native, so the keyboard, screen readers and phone pickers work as people expect.
 */
export function Select<T extends string>({
  options,
  value,
  onChange,
  label,
  icon,
  className = "",
}: SelectProps<T>) {
  return (
    <label className={`select select-sm ${className}`}>
      {icon && (
        <span aria-hidden="true" className="flex shrink-0 text-base-content/70">
          {icon}
        </span>
      )}
      {/* DaisyUI pulls the inner select 12px left and fills it so it covers the
          wrapper's padding; with an icon that covers half the icon, so the
          select starts after it and lets the wrapper's fill show through. */}
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className={icon ? "ms-0 bg-transparent ps-0" : undefined}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
