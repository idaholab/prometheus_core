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

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { contentPair, isColor, parseThemeTokens, tokenNames, tokenValue } from "./themeTokens";

const INDEX_CSS = readFileSync(new URL("../../index.css", import.meta.url), "utf8");

test("reads_each_theme_block_and_its_tokens_in_order", () => {
  const tokens = parseThemeTokens(`
    @plugin "daisyui" { themes: dark --default, light; }
    @plugin "daisyui/theme" {
      name: "light";
      /* --color-ignored: red; */
      --color-base-100: oklch(98% 0.003 247.858);
      --color-primary: #4f46e5;
      --radius-box: 1rem;
    }
    @plugin "daisyui/theme" { name: "dark"; --color-primary: #000; }
  `);

  assert.deepEqual(tokens.themes, {
    light: [
      { name: "--color-base-100", value: "oklch(98% 0.003 247.858)" },
      { name: "--color-primary", value: "#4f46e5" },
      { name: "--radius-box", value: "1rem" },
    ],
    dark: [{ name: "--color-primary", value: "#000" }],
  });
  assert.deepEqual(tokenNames(tokens, isColor), ["--color-base-100", "--color-primary"]);
  assert.equal(tokenValue(tokens, "dark", "--color-base-100"), undefined);
  assert.equal(tokenValue(tokens, "light", "--radius-box"), "1rem");
});

test("adds_the_tokens_written_once_for_every_theme_to_each_theme", () => {
  const tokens = parseThemeTokens(`
    @plugin "daisyui/theme" { name: "light"; --color-base-100: white; }
    @plugin "daisyui/theme" { name: "dark"; --color-base-100: black; }
    :root,
    [data-theme] { /* shared */ --color-line: color-mix(in oklab, red 10%, transparent); }
  `);
  assert.deepEqual(
    tokens.themes.light.map((token) => token.name),
    ["--color-base-100", "--color-line"],
  );
  assert.equal(tokenValue(tokens, "dark", "--color-line"), "color-mix(in oklab, red 10%, transparent)");
});

test("skips_a_theme_block_with_no_name", () => {
  assert.deepEqual(parseThemeTokens(`@plugin "daisyui/theme" { --color-primary: red; }`).themes, {});
});

// The pages show the two themes side by side, so these guard what they rely on
test("index_css_defines_light_and_dark_with_the_same_tokens", () => {
  const { themes } = parseThemeTokens(INDEX_CSS);
  assert.deepEqual(Object.keys(themes).sort(), ["dark", "light"]);

  const names = (theme: string) => themes[theme].map((token) => token.name);
  assert.deepEqual(names("light"), names("dark"), "add a token to both themes, or the page shows a gap");
});

test("every_index_css_color_with_a_content_color_has_it_in_both_themes", () => {
  const tokens = parseThemeTokens(INDEX_CSS);
  const colors = tokenNames(tokens, isColor);
  assert.ok(colors.length >= 20, `expected the DaisyUI color set, found ${colors.length}`);

  for (const name of colors.filter((n) => colors.includes(contentPair(n)))) {
    for (const theme of ["light", "dark"]) {
      assert.ok(tokenValue(tokens, theme, contentPair(name)), `${theme} has no ${contentPair(name)}`);
    }
  }
});
