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

/* Every color the app draws in a project's theme, worked out from the six a
 * person picks (Page, Panels, Lines, Primary, Secondary, Accent) and the
 * status colors. People pick only those, and everything else is worked out,
 * so nobody has to fix every color in the app by hand (PPLT-645). The preview
 * paints with these and the contrast check (appColorPairs.ts) tests them, so
 * the two can't disagree.
 *
 * - Text on the surfaces (base-content) is black or white, whichever reads on
 *   all three. The muted and subtle gray levels are it at the app's 70% and
 *   60% (index.css).
 * - Each tone's text color is the tone itself where it reads at 4.5 : 1 on
 *   Page, Panels and Lines and on its own tint over Page and Panels, else the
 *   nearest of the same hue and chroma that does: lighter in dark, darker in
 *   light. When one surface stops every color of the hue (a mid-gray Panels,
 *   say), that surface is named and the color is worked out for the others,
 *   rather than ending on black or white, so it keeps its meaning. Its mark
 *   (a dot or bar) is the same color, as in the app.
 * - Neutral and the status colors (info, success, warning, error) start from
 *   the app's own for that set. Status colors are locked by default and
 *   worked out the same way, so a locked one passes wherever any color of its
 *   hue can, and keeps its hue (success still reads as green). Unlocked, the
 *   person's color is drawn as picked, and the check and its suggestion work
 *   on it like any other color they picked. */
import { AA_TEXT_RATIO, contrastRatio, readableTextOnAll, type TextColor } from "./contrast";
import { hexToOklch, oklchToHex } from "./linkedBase";
import { remembered } from "./remembered";
import type { StatusTone, ThemeColors, ThemeMode, ThemeStatusColors } from "./themeTypes";

export const STATUS_TONES: readonly StatusTone[] = ["info", "success", "warning", "error"];

/** The tones that have a text color, in the order the check reports them. */
export const INK_TONES = ["primary", "secondary", "neutral", ...STATUS_TONES] as const;
export type InkTone = (typeof INK_TONES)[number];

/** The app's own status colors as text in each set (index.css's -ink values), the start for a locked one. */
export const APP_STATUS_COLORS: Record<ThemeMode, Record<StatusTone, string>> = {
  dark: { info: "#00D3F2", success: "#30BD44", warning: "#FFC200", error: "#FF4B5C" },
  light: { info: "#006984", success: "#137336", warning: "#8A5A00", error: "#B60000" },
};

/** The app's neutral text color in each set (index.css's neutral-ink). Neutral can't be picked. */
export const APP_NEUTRAL_TEXT: Record<ThemeMode, string> = { dark: "#C8CACF", light: "#2B2E33" };

/** The gray text levels as fractions of base-content (index.css: content-muted, content-subtle). */
export const GRAY_LEVELS = { muted: 0.7, subtle: 0.6 } as const;

/** A tone's tint, the fill behind a status pill or a selected item (index.css: tint-<tone> 10%, -strong 15%). */
export const TINT_LEVELS = { tint: 0.1, strong: 0.15 } as const;

/** The hover and selected fills as fractions of base-content (index.css: fill-hover 5%, fill-selected 10%). */
export const FILL_LEVELS = { hover: 0.05, selected: 0.1 } as const;

/** How many lightness steps a search tries between a color and white or black. */
const STEPS = 200;

/** Which way to move a color's lightness to make it read. */
export type Direction = "lighter" | "darker";

/** The way a tone's text color moves to read on the surfaces: lighter in dark, darker in light. */
export const inkDirection = (mode: ThemeMode): Direction => (mode === "dark" ? "lighter" : "darker");

/** `color` with its OKLCH lightness moved `fraction` (0–1) of the way toward white or black. */
export function shifted(color: string, direction: Direction, fraction: number): string {
  const [lightness, chroma, hue] = hexToOklch(color);
  const end = direction === "lighter" ? 1 : 0;
  return oklchToHex([lightness + (end - lightness) * fraction, chroma, hue]);
}

/**
 * The nearest color to `color`, same hue and chroma, that reaches `ratio`
 * against every one of `backgrounds` (each worked out from the candidate, so
 * a tint of the color itself can be one): `color` itself when it already
 * does, else moved toward white or black. When even the end of that range
 * falls short it returns the end, so the check still reports the pair.
 */
export function nearestPassing(
  color: string,
  backgrounds: (candidate: string) => readonly string[],
  direction: Direction,
  ratio: number = AA_TEXT_RATIO,
): string {
  const passes = (candidate: string) =>
    backgrounds(candidate).every((background) => contrastRatio(candidate, background) >= ratio);
  let candidate = color;
  for (let step = 0; step <= STEPS; step++) {
    candidate = step === 0 ? color : shifted(color, direction, step / STEPS);
    if (passes(candidate)) return candidate;
  }
  return candidate;
}

/** `top` laid over `bottom` at `alpha` (0–1), as the opaque "#RRGGBB" the page shows. */
export function mix(top: string, bottom: string, alpha: number): string {
  const channel = (hex: string, offset: number) => Number.parseInt(hex.slice(offset, offset + 2), 16);
  return `#${[1, 3, 5]
    .map((offset) =>
      Math.round(channel(top, offset) * alpha + channel(bottom, offset) * (1 - alpha))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;
}

/** The three surfaces, by the names the check uses. */
export const SURFACE_KEYS = ["page", "panels", "lines"] as const;
export type SurfaceKey = (typeof SURFACE_KEYS)[number];

/** The surfaces a tone's tint is laid over when its text sits on it (the app lays tints over base-100 on base-300). */
export const TINT_SURFACES = ["page", "panels"] as const;

/** What a tone's text color has to read on: the three surfaces, and the tone's tint over Page and Panels. */
export function inkBackgrounds(colors: ThemeColors, tone: string): string[] {
  return [
    ...SURFACE_KEYS.map((key) => colors[key]),
    ...TINT_SURFACES.map((key) => mix(tone, colors[key], TINT_LEVELS.tint)),
  ];
}

/** A tone's worked-out text color, and the surface it can't read on when no color of its hue can. */
interface Ink {
  color: string;
  blockedBy: SurfaceKey | null;
}

/** Whether `color` reads at 4.5 : 1 on every one of `backgrounds`. */
const readsOnAll = (color: string, backgrounds: readonly string[]) =>
  backgrounds.every((background) => contrastRatio(color, background) >= AA_TEXT_RATIO);

/**
 * A tone's text color: its own color moved until it reads on the three
 * surfaces and its tint. When nothing of its hue reads on all of them and one
 * surface is what stops it, that surface is named and the color is worked out
 * for the others: the nearest of its hue that reads on them. So a green on a
 * gray Panels stays a green that reads on Page and Lines, rather than the
 * black the search would end on. When more than one surface stops it, the
 * tone keeps its own color. The key is "mode tone page panels lines". Kept
 * per key, since a suggestion's search moves one color at a time, so the
 * other tones keep the same answer at every step.
 */
const workedOutInk = remembered((key): Ink => {
  const [mode, tone, page, panels, lines] = key.split(" ") as [ThemeMode, string, string, string, string];
  const colors = { page, panels, lines } as ThemeColors;
  const direction = inkDirection(mode);
  const all = () => inkBackgrounds(colors, tone);
  const color = nearestPassing(tone, all, direction);
  if (readsOnAll(color, all())) return { color, blockedBy: null };

  // The surfaces (with their tints) the search's end still fails on. When
  // that's one surface, it's what stops the hue: work the color out for the rest
  const fails = (surface: SurfaceKey) =>
    contrastRatio(color, colors[surface]) < AA_TEXT_RATIO ||
    ((TINT_SURFACES as readonly SurfaceKey[]).includes(surface) &&
      contrastRatio(color, mix(tone, colors[surface], TINT_LEVELS.tint)) < AA_TEXT_RATIO);
  const blocking = SURFACE_KEYS.filter(fails);
  // The end already reads everywhere but `surface`, so a search over the rest
  // finds the color nearest the tone that does
  if (blocking.length === 1) {
    const [surface] = blocking;
    const rest = () => [
      ...SURFACE_KEYS.filter((key) => key !== surface).map((key) => colors[key]),
      ...TINT_SURFACES.filter((key) => key !== surface).map((key) =>
        mix(tone, colors[key], TINT_LEVELS.tint),
      ),
    ];
    return { color: nearestPassing(tone, rest, direction), blockedBy: surface };
  }
  // More than one surface stops it: keep the tone, named by the one it reads worst on
  const worst = (surface: SurfaceKey) => contrastRatio(tone, colors[surface]);
  return { color: tone, blockedBy: SURFACE_KEYS.reduce((a, b) => (worst(b) < worst(a) ? b : a)) };
}, 10_000);

/** Every color worked out for one set of a theme. */
export interface WorkedOutColors {
  /** Text on the three surfaces. */
  baseContent: TextColor;
  /** Each tone's color: the brand tones as picked, neutral and the status tones as used. */
  tone: Record<InkTone, string>;
  /** Each tone's text color, which its mark uses too. */
  ink: Record<InkTone, string>;
  /** For a worked-out tone that no color of its hue can make read, the surface it can't read on. */
  blockedBy: Partial<Record<InkTone, SurfaceKey>>;
}

/** Whether a status color is locked: no color of the person's own is set for it. */
export const isLocked = (status: ThemeStatusColors | undefined, tone: StatusTone) => !status?.[tone];

/** Everything the app draws in `colors` for `mode`, with `status` the person's unlocked status colors. */
export function workedOutColors(
  colors: ThemeColors,
  mode: ThemeMode,
  status?: ThemeStatusColors,
): WorkedOutColors {
  const tone: Record<InkTone, string> = {
    primary: colors.primary,
    secondary: colors.secondary,
    neutral: APP_NEUTRAL_TEXT[mode],
    info: status?.info ?? APP_STATUS_COLORS[mode].info,
    success: status?.success ?? APP_STATUS_COLORS[mode].success,
    warning: status?.warning ?? APP_STATUS_COLORS[mode].warning,
    error: status?.error ?? APP_STATUS_COLORS[mode].error,
  };
  // An unlocked status color is drawn as the person picked it, so the check
  // and the suggestion can work on it. Every other tone's is worked out
  const ink = {} as Record<InkTone, string>;
  const blockedBy: Partial<Record<InkTone, SurfaceKey>> = {};
  for (const key of INK_TONES) {
    const picked = key !== "primary" && key !== "secondary" && key !== "neutral" ? status?.[key] : undefined;
    if (picked) {
      ink[key] = picked;
      continue;
    }
    const worked = workedOutInk(`${mode} ${tone[key]} ${colors.page} ${colors.panels} ${colors.lines}`);
    ink[key] = worked.color;
    if (worked.blockedBy) blockedBy[key] = worked.blockedBy;
  }
  return { baseContent: readableTextOnAll(SURFACE_KEYS.map((key) => colors[key])), tone, ink, blockedBy };
}
