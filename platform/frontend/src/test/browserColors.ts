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

/* Helpers for the browser tests: what color the page actually paints, so a
 * test compares colors rather than class names. */

/**
 * The color a CSS color expression resolves to in the current theme, as
 * getComputedStyle reports it. `cssColor("var(--color-primary)")`, or with a
 * tint, `cssColor("var(--color-primary)", 20)` for the primary at 20% over
 * transparent, the way Tailwind's `/20` mixes it.
 */
export function cssColor(color: string, percent?: number): string {
  const probe = document.createElement("span");
  probe.style.color =
    percent === undefined ? color : `color-mix(in oklab, ${color} ${percent}%, transparent)`;
  document.body.append(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  return resolved;
}

/** A theme token's color, e.g. `token("primary")` for `--color-primary`. */
export const token = (name: string, percent?: number) => cssColor(`var(--color-${name})`, percent);

export const TRANSPARENT = "rgba(0, 0, 0, 0)";

/** The alpha channel of a computed color (1 when it has none). */
export function alpha(color: string): number {
  const match = /\/\s*([\d.]+)\)|rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/.exec(color);
  return match ? Number(match[1] ?? match[2]) : 1;
}

export const THEMES = ["dark", "light"] as const;

/** Switches the page to a theme the way the app does, on <html data-theme>. */
export function setTheme(theme: (typeof THEMES)[number]) {
  document.documentElement.setAttribute("data-theme", theme);
}
