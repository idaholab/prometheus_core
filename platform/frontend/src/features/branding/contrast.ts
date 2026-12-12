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
 * for you" (Figma G′.6), so text on a color is black or white, whichever has
 * the higher contrast.
 *
 * Primary and Secondary are also text themselves (links, labels, outline
 * buttons), as the app's primary-text and secondary-text are. The raw brand
 * color often can't be (#4F46E5 on a dark Page is 2.8 : 1), so the text
 * color is worked out from it the way the app's are: the same hue, lightened
 * in dark and darkened in light until it reads on Page and Panels
 * (brandTextColor).
 *
 * What gets checked is each pair of text and the color it sits on: the text
 * on Page, Panels and Lines, on the Primary, Secondary and Accent buttons,
 * and Primary and Secondary as text on Page and Panels. Page, Panels and Lines share one text color, as base-100, base-200
 * and base-300 share base-content, so a Panels or Lines far from Page can
 * fail even though each alone would pass. On a single brand color black or
 * white always passes (the worst case, a mid gray, is 4.58 : 1), but the
 * check covers it anyway, so a later rule for text can't slip past it.
 *
 * src/test/browserColors.ts has its own luminance math because it reads
 * colors the browser paints, with alpha, rather than "#RRGGBB" data. */
import { hexToOklch, oklchToHex } from "./linkedBase";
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

/** How many lightness steps brandTextColor tries between the brand color and white or black. */
const TEXT_STEPS = 200;

/**
 * The color to draw `brand` in as text on `surfaces`: `brand` itself if it
 * reads on all of them at AA, else the nearest color of the same hue and
 * chroma that does, found by moving its OKLCH lightness up in dark (toward
 * white) or down in light (toward black). When even the end of that range
 * doesn't read, it returns the end, so the check reports the pair: the
 * surfaces are too close to white (dark) or black (light) for any text of
 * that hue. Pure, so the preview and the check can't disagree.
 */
export function brandTextColor(brand: string, surfaces: readonly string[], mode: ThemeMode): string {
  const reads = (text: string) => surfaces.every((surface) => contrastRatio(text, surface) >= AA_TEXT_RATIO);
  if (reads(brand)) return brand;
  const [lightness, chroma, hue] = hexToOklch(brand);
  const end = mode === "dark" ? 1 : 0;
  let text = brand;
  for (let step = 1; step <= TEXT_STEPS; step++) {
    text = oklchToHex([lightness + ((end - lightness) * step) / TEXT_STEPS, chroma, hue]);
    if (reads(text)) break;
  }
  return text;
}

/** The surfaces brand-colored text sits on: Page and Panels. Lines are borders. */
const TEXT_SURFACES = ["page", "panels"] as const;

/** Primary and Secondary as text in `mode`, each worked out by brandTextColor. */
export function brandTextColors(
  colors: ThemeColors,
  mode: ThemeMode,
): Record<"primary" | "secondary", string> {
  const surfaces = TEXT_SURFACES.map((key) => colors[key]);
  return {
    primary: brandTextColor(colors.primary, surfaces, mode),
    secondary: brandTextColor(colors.secondary, surfaces, mode),
  };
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
  /** What it is, as the warning names it, e.g. "Text on Secondary" or "Primary as text on Page". */
  name: string;
  /** The theme color to change to fix it. */
  color: keyof ThemeColors;
  /** Which way to move `color` to fix it. */
  fix: "lighter" | "darker";
  /** Linked is on and the pair is on Panels or Lines, which Page sets: `color` is Page, and turning off Linked is the other fix. */
  linked?: boolean;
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

/**
 * Every text-on-color pair in one set of a theme: text on the three surfaces,
 * on the three buttons, then Primary and Secondary as text on Page and
 * Panels. Black text needs a lighter color behind it and white a darker one.
 * Brand text that can't read means the surface is too close to white (dark)
 * or black (light), so the fix is a darker or lighter surface. With `linked`
 * on, Panels and Lines can't be set, since they step from Page by a fixed
 * lightness, so a pair on either names Page as the color to change, the same
 * way, and says Linked can be turned off instead.
 */
export function themeContrastPairs(colors: ThemeColors, mode: ThemeMode, linked = false): ContrastPair[] {
  const text = themeTextColors(colors);
  const fill = (key: keyof ThemeColors): ContrastPair => ({
    name: `Text on ${THEME_COLOR_NAMES[key]}`,
    color: key,
    fix: text[key] === "#FFFFFF" ? "darker" : "lighter",
    text: text[key],
    background: colors[key],
  });
  const brandText = brandTextColors(colors, mode);
  const asText = (brand: "primary" | "secondary", surface: (typeof TEXT_SURFACES)[number]): ContrastPair => ({
    name: `${THEME_COLOR_NAMES[brand]} as text on ${THEME_COLOR_NAMES[surface]}`,
    color: surface,
    fix: mode === "dark" ? "darker" : "lighter",
    text: brandText[brand],
    background: colors[surface],
  });
  const pairs = [
    ...(Object.keys(THEME_COLOR_NAMES) as (keyof ThemeColors)[]).map(fill),
    ...(["primary", "secondary"] as const).flatMap((brand) =>
      TEXT_SURFACES.map((surface) => asText(brand, surface)),
    ),
  ];
  if (!linked) return pairs;
  return pairs.map((pair) =>
    pair.color === "panels" || pair.color === "lines" ? { ...pair, color: "page", linked: true } : pair,
  );
}

/**
 * A ratio as the Alert shows it, to one decimal, rounded down so a failing
 * ratio never reads as 4.5.
 */
export function formatRatio(ratio: number): string {
  return (Math.floor(ratio * 10) / 10).toFixed(1);
}

/**
 * What the Alert says about a failure, in plain words first and the ratio
 * second: "Text on Secondary is hard to read. Pick a darker Secondary to
 * save. (Contrast 2.9 : 1, needs 4.5 : 1.)" `mode` names the set when it
 * isn't the one being edited, so a failure off screen still says where it is.
 */
export function contrastFailureMessage(failure: ContrastFailure, mode?: ThemeMode): string {
  const subject = mode
    ? `In the ${mode} colors, ${failure.name.charAt(0).toLowerCase()}${failure.name.slice(1)}`
    : failure.name;
  const pick = `Pick a ${failure.fix} ${THEME_COLOR_NAMES[failure.color]}${failure.linked ? " or turn off Linked" : ""}`;
  return `${subject} is hard to read. ${pick} to save. (Contrast ${formatRatio(failure.ratio)} : 1, needs ${AA_TEXT_RATIO} : 1.)`;
}
