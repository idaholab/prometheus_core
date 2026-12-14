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

/* Every surface or gray-text token class the app uses is defined in
 * index.css. Tailwind writes no CSS for a class it doesn't know, so a typo
 * such as bg-tint-warnning would otherwise leave the element with no fill or
 * border and fail nothing. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

const SRC_DIR = fileURLToPath(new URL("..", import.meta.url));
const INDEX_CSS = readFileSync(join(SRC_DIR, "index.css"), "utf8");

const UTILITIES =
  "bg|text|border(?:-[trblxyse])?|ring|inset-ring|outline|divide|from|via|to|fill|stroke|decoration|caret|placeholder";

/**
 * A color token class: a utility, any variants, and a name in one of the
 * token families. Not followed by `<`, so `bg-tint-<tone>` in a sentence
 * isn't read as a class.
 */
const COLOR_TOKEN = new RegExp(
  `(?<![\\w/-])(?:[a-z-]+:)*(?:${UTILITIES})-((?:line|fill|tint|overlay)(?:-[\\w-]+)?|content-[\\w-]+)(?![\\w<-])`,
  "g",
);
const SHADOW_TOKEN = /(?<![\w/-])(?:[a-z-]+:)*shadow-((?:raised|overlay|dock)[\w-]*)(?![\w<-])/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return relative(SRC_DIR, path) === "test" ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [relative(SRC_DIR, path)] : [];
  });
}

/** The token names a source uses that index.css doesn't define, as "kind name". */
function undefinedTokens(source: string, css = INDEX_CSS): string[] {
  const colors = [...source.matchAll(COLOR_TOKEN)].map((m) => m[1]);
  const shadows = [...source.matchAll(SHADOW_TOKEN)].map((m) => m[1]);
  return [
    ...colors.filter((name) => !css.includes(`--color-${name}:`)).map((name) => `color ${name}`),
    ...shadows.filter((name) => !css.includes(`--shadow-${name}:`)).map((name) => `shadow ${name}`),
  ];
}

test("every_surface_token_class_is_defined_in_index_css", () => {
  const missing = sourceFiles(SRC_DIR).flatMap((file) =>
    undefinedTokens(readFileSync(join(SRC_DIR, file), "utf8")).map((name) => `${file}: ${name}`),
  );
  assert.deepEqual(missing, [], "fix the class name, or add the token to src/index.css in its own change");
});

// The check reads names the way they're written, so an empty result above
// means every name was found, not that none were looked for
test("a_misspelled_token_is_caught_and_real_ones_pass", () => {
  const css = "--color-tint-warning: x; --color-line: x; --color-content-subtle: x; --shadow-overlay: x;";
  const sample =
    '"bg-tint-warnning hover:border-line-primry text-content-subtel shadow-overlayy bg-tint-warning border-line text-content-subtle hover:shadow-overlay" // bg-tint-<tone> stroke-linejoin="round" fill-rule';
  assert.deepEqual(undefinedTokens(sample, css), [
    "color tint-warnning",
    "color line-primry",
    "color content-subtel",
    "shadow overlayy",
  ]);
});
