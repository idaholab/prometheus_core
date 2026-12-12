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

/* Each tone's text color is -ink (text-error-ink), not -text: PPLT-644 renamed
 * it, because text-error-text reads like a stutter. This fails on the old
 * name anywhere in src or index.css, tests included, and in the docs that
 * describe the tokens (the frontend README and platform/CLAUDE.md), so a
 * branch written before the rename can't bring it back when it's rebased. The fix is the one
 * line in the message. Storybook's Updates page keeps the old names in the
 * entries written before the rename, since that's what they said then. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

const SRC_DIR = fileURLToPath(new URL("..", import.meta.url));
const FRONTEND_DIR = join(SRC_DIR, "..");
// The docs that name tone tokens, relative to platform/frontend
const DOCS = ["README.md", "../CLAUDE.md"];
// A tone's name, or a template that builds one (`--color-${tone}-text`)
const OLD_NAME =
  /(?:\b(?:primary|secondary|accent|neutral|info|success|warning|error)|\$\{\w+\})-text(?![a-zA-Z0-9-])/g;
// History, not usage; and this file, which names what it looks for
const SKIPPED = new Set(["dev/storybook-docs/updates.ts", "test/inkNames.test.ts"]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|css)$/.test(entry.name) ? [relative(SRC_DIR, path)] : [];
  });
}

function oldNames(dir: string, files: string[]): string[] {
  return files.flatMap((file) =>
    [...readFileSync(join(dir, file), "utf8").matchAll(OLD_NAME)].map((match) => `${file}: ${match[0]}`),
  );
}

test("tone_text_colors_use_the_ink_name", () => {
  const found = [
    ...oldNames(
      SRC_DIR,
      sourceFiles(SRC_DIR).filter((file) => !SKIPPED.has(file)),
    ),
    ...oldNames(FRONTEND_DIR, DOCS),
  ];
  assert.deepEqual(
    found,
    [],
    "rename -text to -ink: perl -pi -e 's/\\b(primary|secondary|accent|neutral|info|success|warning|error)-text(?![a-zA-Z0-9-])/$1-ink/g' <files> (accent has no -ink: use primary-ink)",
  );
});
