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

/* Reads the theme tokens out of index.css, so the Storybook token pages list
 * whatever the CSS defines: a token added or renamed there shows up on the page
 * with no edit here. Each `@plugin "daisyui/theme" { name: "..."; --x: ...; }`
 * block is one theme. Tokens written once for every theme, in the
 * `:root, [data-theme] { ... }` block, are added to each theme after its own. */

export interface ThemeToken {
  /** The CSS variable, with its leading dashes: `--color-primary`. */
  name: string;
  /** The value as written in index.css: `oklch(98% 0.003 247.858)`. */
  value: string;
}

export interface ThemeTokens {
  /** Theme name to its tokens, in the order index.css lists them. */
  themes: Record<string, ThemeToken[]>;
}

const THEME_BLOCK = /@plugin\s+"daisyui\/theme"\s*\{([^}]*)\}/g;
const THEME_NAME = /(?:^|[;\s])name:\s*"([^"]+)"/;
const TOKEN = /(--[\w-]+)\s*:\s*([^;]+);/g;
const COMMENT = /\/\*[\s\S]*?\*\//g;
const SHARED_BLOCK = /:root,\s*\[data-theme\]\s*\{([^}]*)\}/;

export function parseThemeTokens(css: string): ThemeTokens {
  const themes: Record<string, ThemeToken[]> = {};
  const plain = css.replace(COMMENT, "");
  const tokensIn = (body: string) =>
    [...body.matchAll(TOKEN)].map((m) => ({ name: m[1], value: m[2].trim() }));
  const shared = tokensIn(SHARED_BLOCK.exec(plain)?.[1] ?? "");
  for (const block of plain.matchAll(THEME_BLOCK)) {
    const body = block[1];
    const name = THEME_NAME.exec(body)?.[1];
    if (!name) continue;
    themes[name] = [...tokensIn(body), ...shared];
  }
  return { themes };
}

/** Token names in any theme, first-seen order. A token one theme lacks is still listed. */
export function tokenNames(tokens: ThemeTokens, filter: (name: string) => boolean): string[] {
  const names = new Set<string>();
  for (const list of Object.values(tokens.themes)) {
    for (const token of list) if (filter(token.name)) names.add(token.name);
  }
  return [...names];
}

/** A token's value in one theme, or undefined when that theme doesn't set it. */
export function tokenValue(tokens: ThemeTokens, theme: string, name: string): string | undefined {
  return tokens.themes[theme]?.find((token) => token.name === name)?.value;
}

export const isColor = (name: string) => name.startsWith("--color-");

/** A color's paired text color (`--color-primary` → `--color-primary-content`). */
export const contentPair = (name: string) => `${name}-content`;

/** A color's text color for the page (`--color-primary` → `--color-primary-text`). */
export const textPair = (name: string) => `${name}-text`;

/** A color's mark color, for a dot or bar on the page (`--color-success` → `--color-success-mark`). */
export const markPair = (name: string) => `${name}-mark`;

/** Whether a color is one of another color's pairs, shown on that color's row. */
export const isPairOf = (colors: string[], name: string) =>
  colors.some((base) => [contentPair(base), textPair(base), markPair(base)].includes(name));
