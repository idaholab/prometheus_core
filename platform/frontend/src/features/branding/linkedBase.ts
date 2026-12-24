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

/* The Theme card's Linked rule: with Linked on, Panels and Lines are worked
 * out from Page. Each is Page with its OKLCH lightness lowered by a fixed
 * step and its chroma and hue kept, the same steps index.css takes from
 * base-100 to base-200 and base-300 in that mode:
 *
 *   dark:  base-100 20.768%, base-200 18.314% (−2.454), base-300 14.86% (−5.908)
 *   light: base-100 98%,     base-200 96%     (−2),     base-300 92%    (−6)
 *
 * In both themes base-200 and base-300 are darker than base-100, so Panels
 * and Lines are too. A step that would go below black stops at black, and a
 * color outside sRGB is clipped to it. */
import { remembered } from "./remembered";
import type { ThemeColors, ThemeMode } from "./themeTypes";

/** How far Panels and Lines sit below Page in OKLCH lightness (0–1), per mode, from index.css. */
export const LINKED_STEPS: Record<ThemeMode, { panels: number; lines: number }> = {
  dark: { panels: 0.20768 - 0.18314, lines: 0.20768 - 0.1486 },
  light: { panels: 0.98 - 0.96, lines: 0.98 - 0.92 },
};

/** An OKLCH color: lightness 0–1, chroma, hue in degrees. */
export type Oklch = [l: number, c: number, h: number];

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const clip = (c: number) => Math.min(1, Math.max(0, c));

/**
 * A "#RRGGBB" color in OKLCH (Björn Ottosson's matrices, as CSS Color 4 uses).
 * Kept per color, since the theme check converts
 * the same colors over and over while it searches. Treat the result as read
 * only: it's shared between callers.
 */
export const hexToOklch = remembered(toOklch, 50_000);

function toOklch(hex: string): Oklch {
  const [r, g, b] = [1, 3, 5].map((offset) =>
    toLinear(Number.parseInt(hex.slice(offset, offset + 2), 16) / 255),
  );
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [lightness, Math.hypot(a, bb), (Math.atan2(bb, a) * 180) / Math.PI];
}

/** An OKLCH color as "#RRGGBB", clipped to sRGB. */
export function oklchToHex([lightness, chroma, hue]: Oklch): string {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return `#${rgb
    .map((c) =>
      Math.round(clip(toGamma(clip(c))) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;
}

/** `page` with its OKLCH lightness lowered by `step`, stopping at black. */
function stepDown(page: string, step: number): string {
  const [lightness, chroma, hue] = hexToOklch(page);
  const next = lightness - step;
  return next <= 0 ? "#000000" : oklchToHex([next, chroma, hue]);
}

/** Panels and Lines worked out from Page for `mode`, by the Linked rule. */
export function linkedBase(page: string, mode: ThemeMode): Pick<ThemeColors, "panels" | "lines"> {
  const steps = LINKED_STEPS[mode];
  return { panels: stepDown(page, steps.panels), lines: stepDown(page, steps.lines) };
}

/** `colors` with Panels and Lines worked out from Page for `mode`. */
export function withLinkedBase(colors: ThemeColors, mode: ThemeMode): ThemeColors {
  return { ...colors, ...linkedBase(colors.page, mode) };
}

/** Whether `colors`' Panels and Lines are what the Linked rule works out from its Page. */
export function followsLinkedRule(colors: ThemeColors, mode: ThemeMode): boolean {
  const { panels, lines } = linkedBase(colors.page, mode);
  return colors.panels === panels && colors.lines === lines;
}
