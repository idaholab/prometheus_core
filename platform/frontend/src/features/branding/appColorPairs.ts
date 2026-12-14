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

/* Every color pair the app draws, for the Theme card's contrast check
 * (PPLT-645): what's drawn, on what, and the ratio it needs. A custom theme
 * can break any of them, so the check tests all of them in both sets, and
 * Save stays blocked until every one passes. There's no way around it: the
 * app must meet WCAG 2.1 AA (Section 508).
 *
 * TOKEN_CHECKS names every color token in index.css and says which kind of
 * pair covers it, or why none does. appColorPairs.test.ts fails when
 * index.css gains a color token that isn't there, so a new token can't slip
 * past the picker.
 *
 * - Text (4.5 : 1): gray text (base-content, muted, subtle) on each surface
 *   and subtle text on each tint and on the hover and selected fills, each
 *   tone's text color on each surface and
 *   on its own tint, and black or white text on each brand and status color
 *   (a solid button such as "Review in Approval Queue").
 * - Marks (3 : 1): each tone's mark on each surface.
 *
 * Accent isn't checked on the surfaces: it's decorative (the logo mark, an
 * icon beside its label), which WCAG exempts, and text and icons that mean
 * something use Primary's text color instead.
 *
 * Each pair also names the color a person changes to fix it, which is one
 * they picked: a surface, a brand color, or a status color once unlocked.
 * A locked status color and neutral are worked out, so they're never it. */
import { AA_TEXT_RATIO, contrastRatio, readableTextOn, THEME_COLOR_NAMES } from "./contrast";
import {
  FILL_LEVELS,
  GRAY_LEVELS,
  INK_TONES,
  mix,
  STATUS_TONES,
  SURFACE_KEYS,
  TINT_LEVELS,
  TINT_SURFACES,
  workedOutColors,
  type Direction,
  type InkTone,
  type SurfaceKey,
} from "./themeColors";
import type { StatusTone, ThemeColors, ThemeMode, ThemeStatusColors } from "./themeTypes";

/** WCAG 2.1 AA's minimum for a part of the UI or a graphic, such as a dot or a logo mark. */
export const AA_MARK_RATIO = 3;

/** A color a person can change: one of the six picked colors, or a status color once unlocked. */
export type FixableColor = keyof ThemeColors | StatusTone;

/** Each fixable color's name, as the card labels it. */
export const FIXABLE_NAMES: Record<FixableColor, string> = {
  ...THEME_COLOR_NAMES,
  info: "Info",
  success: "Success",
  warning: "Warning",
  error: "Error",
};

/** How index.css's color tokens are checked: by which kind of pair, or why not at all. */
export type TokenCheck =
  | "surface"
  | "gray text"
  | "tone"
  | "tone text"
  | "tone mark"
  | "tint"
  | "fill"
  | "text on color"
  | { exempt: string };

const SOFT_BORDER = { exempt: "a soft border beside text or an icon that carries the meaning" };

/**
 * Every color token in index.css and how the check covers it. A token that
 * isn't here fails appColorPairs.test.ts, so adding one means deciding how a
 * custom theme is checked against it.
 */
export const TOKEN_CHECKS: Record<string, TokenCheck> = {
  "--color-base-100": "surface",
  "--color-base-200": "surface",
  "--color-base-300": "surface",
  "--color-base-content": "gray text",
  "--color-content-muted": "gray text",
  "--color-content-subtle": "gray text",
  "--color-primary": "tone",
  "--color-secondary": "tone",
  "--color-neutral": "tone",
  "--color-info": "tone",
  "--color-success": "tone",
  "--color-warning": "tone",
  "--color-error": "tone",
  "--color-accent": {
    exempt:
      "decorative only (the logo mark, an icon beside its label), which WCAG exempts. The brand indigo itself is 2.8 : 1 on the dark page",
  },
  "--color-primary-content": "text on color",
  "--color-secondary-content": "text on color",
  "--color-accent-content": "text on color",
  "--color-neutral-content": {
    exempt: "neutral's fill and text are the app's own grays, the same in every theme",
  },
  "--color-info-content": "text on color",
  "--color-success-content": "text on color",
  "--color-warning-content": "text on color",
  "--color-error-content": "text on color",
  "--color-tint-primary": "tint",
  "--color-tint-info": "tint",
  "--color-tint-success": "tint",
  "--color-tint-warning": "tint",
  "--color-tint-error": "tint",
  "--color-tint-primary-strong": "tint",
  "--color-tint-info-strong": "tint",
  "--color-tint-warning-strong": "tint",
  "--color-tint-error-strong": "tint",
  "--color-fill-hover": "fill",
  "--color-fill-selected": "fill",
  "--color-line": { exempt: "a divider, which WCAG doesn't require to contrast" },
  "--color-line-strong": { exempt: "a hovered divider, which WCAG doesn't require to contrast" },
  "--color-line-primary": SOFT_BORDER,
  "--color-line-info": SOFT_BORDER,
  "--color-line-success": SOFT_BORDER,
  "--color-line-warning": SOFT_BORDER,
  "--color-line-error": SOFT_BORDER,
  "--color-overlay": { exempt: "a frosted control over a 3D view, read against the view, not the theme" },
  // Each tone's text and mark colors. Accent has neither: it's decorative (PPLT-644)
  ...Object.fromEntries(
    ["primary", "secondary", "neutral", "info", "success", "warning", "error"].flatMap((tone) => [
      [`--color-${tone}-ink`, "tone text"],
      [`--color-${tone}-mark`, "tone mark"],
    ]),
  ),
};

/** One color drawn on another, and what it needs. */
export interface AppColorPair {
  /** What it is, as the warning names it: "Warning text on Lines". */
  name: string;
  /** The color drawn. */
  text: string;
  /** What it's drawn on. */
  background: string;
  /** The ratio it needs: 4.5 for text, 3 for a mark. */
  ratio: number;
  /** The color to change to fix it, and which way. */
  color: FixableColor;
  fix: Direction;
}

const TONE_NAMES: Record<InkTone, string> = {
  primary: "Primary",
  secondary: "Secondary",
  neutral: "Neutral",
  info: "Info",
  success: "Success",
  warning: "Warning",
  error: "Error",
};

/** The tones that have a tint in the app (index.css tint-<tone>). */
const TINTED_TONES = ["primary", "info", "success", "warning", "error"] as const satisfies readonly InkTone[];

/**
 * Which way to move a color so it reads better against `other`: away from
 * it. Against light text a surface goes darker, against a dark surface a
 * text color goes lighter.
 */
export const awayFrom = (other: string): Direction =>
  contrastRatio(other, "#000000") > contrastRatio(other, "#FFFFFF") ? "darker" : "lighter";

/** Every pair the app draws in one set of a theme, with `status` the person's unlocked status colors. */
export function appColorPairs(
  colors: ThemeColors,
  mode: ThemeMode,
  status?: ThemeStatusColors,
): AppColorPair[] {
  const worked = workedOutColors(colors, mode, status);
  const pairs: AppColorPair[] = [];
  const onSurface = (name: string, text: string, surface: SurfaceKey, ratio = AA_TEXT_RATIO) =>
    pairs.push({
      name: `${name} on ${THEME_COLOR_NAMES[surface]}`,
      text,
      background: colors[surface],
      ratio,
      color: surface,
      fix: awayFrom(text),
    });

  // Gray text on each surface. Muted and subtle are base-content laid over the surface
  for (const surface of SURFACE_KEYS) {
    onSurface("Text", worked.baseContent, surface);
    onSurface("Muted text", mix(worked.baseContent, colors[surface], GRAY_LEVELS.muted), surface);
    onSurface("Subtle text", mix(worked.baseContent, colors[surface], GRAY_LEVELS.subtle), surface);
  }

  // Subtle text, the lightest gray, on each tone's stronger tint over Page and Panels
  for (const tone of TINTED_TONES) {
    for (const surface of TINT_SURFACES) {
      const background = mix(worked.tone[tone], colors[surface], TINT_LEVELS.strong);
      pairs.push({
        name: `Subtle text on the ${TONE_NAMES[tone].toLowerCase()} tint over ${THEME_COLOR_NAMES[surface]}`,
        text: mix(worked.baseContent, background, GRAY_LEVELS.subtle),
        background,
        ratio: AA_TEXT_RATIO,
        color: surface,
        fix: awayFrom(worked.baseContent),
      });
    }
  }

  // Subtle text on the hover and selected fills (a hovered row, a selected
  // tab, a count), base-content laid over Page and Panels
  for (const [fill, level] of [
    ["hover", FILL_LEVELS.hover],
    ["selected", FILL_LEVELS.selected],
  ] as const) {
    for (const surface of TINT_SURFACES) {
      const background = mix(worked.baseContent, colors[surface], level);
      pairs.push({
        name: `Subtle text on the ${fill} fill over ${THEME_COLOR_NAMES[surface]}`,
        text: mix(worked.baseContent, background, GRAY_LEVELS.subtle),
        background,
        ratio: AA_TEXT_RATIO,
        color: surface,
        fix: awayFrom(worked.baseContent),
      });
    }
  }

  // Each tone's text color on each surface and its own tint, and its mark on
  // each surface. An unlocked status color is drawn as picked, so it's what to
  // change. Every other tone's text color is worked out and fails only when no
  // color of its hue reads, so the surface is what to change
  for (const tone of INK_TONES) {
    const ink = worked.ink[tone];
    const unlocked =
      tone !== "primary" && tone !== "secondary" && tone !== "neutral" && Boolean(status?.[tone]);
    const fixFor = (surface: SurfaceKey): Pick<AppColorPair, "color" | "fix"> =>
      unlocked
        ? { color: tone as StatusTone, fix: awayFrom(colors[surface]) }
        : { color: surface, fix: awayFrom(ink) };
    for (const surface of SURFACE_KEYS) {
      const base = { text: ink, background: colors[surface], ...fixFor(surface) };
      pairs.push({
        ...base,
        name: `${TONE_NAMES[tone]} text on ${THEME_COLOR_NAMES[surface]}`,
        ratio: AA_TEXT_RATIO,
      });
      pairs.push({
        ...base,
        name: `${TONE_NAMES[tone]} mark on ${THEME_COLOR_NAMES[surface]}`,
        ratio: AA_MARK_RATIO,
      });
    }
    if ((TINTED_TONES as readonly InkTone[]).includes(tone)) {
      for (const surface of TINT_SURFACES) {
        pairs.push({
          name: `${TONE_NAMES[tone]} text on its tint over ${THEME_COLOR_NAMES[surface]}`,
          text: ink,
          background: mix(worked.tone[tone], colors[surface], TINT_LEVELS.tint),
          ratio: AA_TEXT_RATIO,
          ...fixFor(surface),
        });
      }
    }
  }

  // Black or white text on each brand color and each status color's fill
  const fills: [FixableColor, string][] = [
    ...(["primary", "secondary", "accent"] as const).map(
      (brand) => [brand, colors[brand]] as [FixableColor, string],
    ),
    ...STATUS_TONES.map((tone) => [tone, worked.tone[tone]] as [FixableColor, string]),
  ];
  for (const [color, fill] of fills) {
    const text = readableTextOn(fill);
    pairs.push({
      name: `Text on ${FIXABLE_NAMES[color]}`,
      text,
      background: fill,
      ratio: AA_TEXT_RATIO,
      color,
      fix: awayFrom(text),
    });
  }

  return pairs;
}

/** A pair below its ratio, with the ratio it has. */
export interface AppColorFailure extends AppColorPair {
  actual: number;
}

/** The pairs below their ratio, in the order given. */
export function appColorFailures(pairs: readonly AppColorPair[]): AppColorFailure[] {
  return pairs
    .map((pair) => ({ ...pair, actual: contrastRatio(pair.text, pair.background) }))
    .filter((pair) => pair.actual < pair.ratio);
}
