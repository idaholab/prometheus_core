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

export const THEMES = ["dark", "light"] as const;

/** Switches the page to a theme the way the app does, on <html data-theme>. */
export function setTheme(theme: (typeof THEMES)[number]) {
  document.documentElement.setAttribute("data-theme", theme);
}

/** A CSS color as sRGB 0–255 plus alpha 0–1, by painting it on a canvas. */
function rgba(color: string): [number, number, number, number] {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255];
}

/**
 * Colors painted one over another, bottom first, as the opaque color the
 * page shows: `layered(token("base-300"), token("tint-warning"))` is the
 * warning tint on base-300. For text on a tint, compare against this.
 */
export function layered(...colors: string[]): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  for (const color of colors) {
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

/** WCAG relative luminance of an opaque sRGB color. */
function luminance([r, g, b]: number[]): number {
  const linear = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/**
 * The WCAG contrast ratio of a text color on a surface, both as CSS colors
 * (`token("content-subtle")`, `token("base-300")`). A see-through text color
 * is blended over the surface first, as the page paints it.
 */
export function contrastRatio(text: string, surface: string): number {
  const [tr, tg, tb, ta] = rgba(text);
  const back = rgba(surface);
  const blended = [tr, tg, tb].map((c, i) => c * ta + back[i] * (1 - ta));
  const [high, low] = [luminance(blended), luminance(back)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}
