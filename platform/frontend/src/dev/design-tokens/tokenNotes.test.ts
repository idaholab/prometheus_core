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
import { contentPair, isColor, parseThemeTokens, textPair, tokenNames } from "./themeTokens";
import { COLOR_NOTES, SHAPE_NOTES } from "./tokenNotes";

const tokens = parseThemeTokens(readFileSync(new URL("../../index.css", import.meta.url), "utf8"));

test("every_index_css_token_has_a_note_saying_what_it_is_for", () => {
  const colors = tokenNames(tokens, isColor);
  // A -content or -text color is explained on its base color's row
  const colorRows = colors.filter(
    (name) => !colors.some((base) => contentPair(base) === name || textPair(base) === name),
  );
  const shapes = tokenNames(tokens, (name) => !isColor(name));

  assert.deepEqual(
    [...colorRows.filter((name) => !COLOR_NOTES[name]), ...shapes.filter((name) => !SHAPE_NOTES[name])],
    [],
    "add a note for these tokens in src/dev/design-tokens/tokenNotes.ts",
  );
});

test("no_note_is_left_for_a_token_index_css_no_longer_defines", () => {
  const all = new Set(tokenNames(tokens, () => true));
  assert.deepEqual(
    [...Object.keys(COLOR_NOTES), ...Object.keys(SHAPE_NOTES)].filter((name) => !all.has(name)),
    [],
    "remove these notes from tokenNotes.ts, or rename them to match index.css",
  );
});
