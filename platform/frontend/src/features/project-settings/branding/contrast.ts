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

/* WCAG 2.1 contrast for the Theme card: which text color reads on each of
 * the project's colors, and the check that blocks saving. "Text on it is set
 * for you" (Figma G′.6), so text is black or white, whichever has the higher
 * contrast.
 *
 * What gets checked is each pair of text and the color it sits on: the text
 * on Page, Panels and Lines, and on the Primary, Secondary and Accent
 * buttons. Page, Panels and Lines share one text color, as base-100, base-200
 * and base-300 share base-content, so a Panels or Lines far from Page can
 * fail even though each alone would pass. On a single brand color black or
 * white always passes (the worst case, a mid gray, is 4.58 : 1), but the
 * check covers it anyway, so a later rule for text can't slip past it.
 *
 * src/test/browserColors.ts has its own luminance math because it reads
 * colors the browser paints, with alpha, rather than "#RRGGBB" data. */
import type { ThemeColors, ThemeMode } from "./themeTypes";

/** WCAG 2.1 AA's minimum for normal-size text. */
export const AA_TEXT_RATIO = 4.5;

export type TextColor = "#000000" | "#FFFFFF";

/** WCAG relative luminance of a "#RRGGBB" color. */
export function luminance(hex: string): number {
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

/** Text on a color, and whether it reads. */
export interface ContrastPair {
  /** The color's name, e.g. "Secondary". */
  name: string;
  text: string;
  background: string;
}

/** A pair below AA. */
export interface ContrastFailure extends ContrastPair {
  ratio: number;
}

/** The pairs below AA_TEXT_RATIO, in the order given. */
export function contrastFailures(pairs: readonly ContrastPair[]): ContrastFailure[] {
  return pairs
    .map((pair) => ({ ...pair, ratio: contrastRatio(pair.text, pair.background) }))
    .filter((pair) => pair.ratio < AA_TEXT_RATIO);
}

/** Every text-on-color pair in a theme: the three surfaces, then the three buttons. */
export function themeContrastPairs(colors: ThemeColors): ContrastPair[] {
  const text = themeTextColors(colors);
  return (Object.keys(THEME_COLOR_NAMES) as (keyof ThemeColors)[]).map((key) => ({
    name: THEME_COLOR_NAMES[key],
    text: text[key],
    background: colors[key],
  }));
}

/**
 * A ratio as the Alert shows it, to one decimal, rounded down so a failing
 * ratio never reads as 4.5.
 */
export function formatRatio(ratio: number): string {
  return (Math.floor(ratio * 10) / 10).toFixed(1);
}

/**
 * What the Alert says about a failure, worded as G′.6's example: "Text on
 * Secondary is 2.9 : 1, below the 4.5 : 1 AA minimum. Pick a darker
 * Secondary to save." White text needs a darker color and black text a
 * lighter one. `mode` names the set when it isn't the one being edited.
 */
export function contrastFailureMessage(failure: ContrastFailure, mode?: ThemeMode): string {
  const direction = failure.text === "#FFFFFF" ? "darker" : "lighter";
  const subject = mode ? `In the ${mode} colors, text` : "Text";
  return `${subject} on ${failure.name} is ${formatRatio(failure.ratio)} : 1, below the ${AA_TEXT_RATIO} : 1 AA minimum. Pick a ${direction} ${failure.name} to save.`;
}
