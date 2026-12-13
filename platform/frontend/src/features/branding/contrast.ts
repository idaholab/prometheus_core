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

/* WCAG 2.1 contrast math for the Theme card: luminance, the ratio, and
 * which of black or white reads on a color. "Text on it is set for you"
 * (Figma G′.6), so text on a color is black or white, whichever has the
 * higher contrast. Page, Panels and Lines share one text color, as
 * base-100, base-200 and base-300 share base-content, picked for the worst
 * of the three (readableTextOnAll).
 *
 * The check that blocks saving is built on this: themeColors.ts works out
 * every color the app draws from a theme, appColorPairs.ts lists every pair
 * it checks, and themeCheck.ts turns failures into the warning's lines.
 *
 * src/test/browserColors.ts has its own luminance math because it reads
 * colors the browser paints, with alpha, rather than "#RRGGBB" data. */
import { remembered } from "./remembered";
import type { ThemeColors } from "./themeTypes";

/** WCAG 2.1 AA's minimum for normal-size text. */
export const AA_TEXT_RATIO = 4.5;

export type TextColor = "#000000" | "#FFFFFF";

/**
 * WCAG relative luminance of a "#RRGGBB" color. Kept per color, since the
 * theme check measures the same few hundred colors over and over.
 */
export const luminance = remembered(relativeLuminance, 50_000);

function relativeLuminance(hex: string): number {
  const channel = (offset: number) => {
    const c = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** The WCAG contrast ratio of two "#RRGGBB" colors, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

/** Black or white, whichever reads better on `background`. */
export function readableTextOn(background: string): TextColor {
  return readableTextOnAll([background]);
}

/** Black or white, whichever reads better on the worst of `backgrounds`, for text they share. */
export function readableTextOnAll(backgrounds: readonly string[]): TextColor {
  const worst = (text: string) =>
    Math.min(...backgrounds.map((background) => contrastRatio(text, background)));
  return worst("#000000") >= worst("#FFFFFF") ? "#000000" : "#FFFFFF";
}

/** Each theme color's name as the card labels it, in the order the check reports them. */
export const THEME_COLOR_NAMES: Record<keyof ThemeColors, string> = {
  page: "Page",
  panels: "Panels",
  lines: "Lines",
  primary: "Primary",
  secondary: "Secondary",
  accent: "Accent",
};

const SURFACES = ["page", "panels", "lines"] as const;

/** The text color worked out for each of a theme's colors: one shared by the three surfaces, one per brand color. */
export function themeTextColors(colors: ThemeColors): Record<keyof ThemeColors, TextColor> {
  const surfaceText = readableTextOnAll(SURFACES.map((key) => colors[key]));
  return {
    page: surfaceText,
    panels: surfaceText,
    lines: surfaceText,
    primary: readableTextOn(colors.primary),
    secondary: readableTextOn(colors.secondary),
    accent: readableTextOn(colors.accent),
  };
}

/**
 * A ratio as the Alert shows it, to one decimal, rounded down so a failing
 * ratio never reads as 4.5.
 */
export function formatRatio(ratio: number): string {
  return (Math.floor(ratio * 10) / 10).toFixed(1);
}
