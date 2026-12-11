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

/* Gray text uses a named level (text-base-content, text-content-muted,
 * text-content-subtle), never an opacity of base-content, which is how text
 * ended up below 4.5:1 before. This fails on a text-base-content/N in app
 * code, except the disabled and hidden-item states listed here, which WCAG
 * exempts. grayText.browser.test.tsx checks the levels' contrast. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { INACTIVE_GRAY_TEXT } from "./inactiveStates";

const SRC_DIR = fileURLToPath(new URL("..", import.meta.url));
const RAW_GRAY = /(?<![\w/-])(?:[a-z-]+:)*text-base-content\/\d+/g;

// Inactive states, named in inactiveStates.ts with the reason for each
const ALLOWED: Record<string, string[]> = Object.fromEntries(
  Object.entries(INACTIVE_GRAY_TEXT).map(([file, cls]) => [file, [cls]]),
);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    // src/test holds the guards and their helpers, which name the classes they look for
    if (entry.isDirectory()) return relative(SRC_DIR, path) === "test" ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [relative(SRC_DIR, path)]
      : [];
  });
}

test("gray_text_uses_a_named_level_not_an_opacity", () => {
  const found = sourceFiles(SRC_DIR).flatMap((file) =>
    [...readFileSync(join(SRC_DIR, file), "utf8").matchAll(RAW_GRAY)]
      .map((match) => match[0])
      .filter((cls) => !ALLOWED[file]?.includes(cls))
      .map((cls) => `${file}: ${cls}`),
  );
  assert.deepEqual(found, [], "use text-base-content, text-content-muted or text-content-subtle instead");
});
