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
import { FIXTURE_PROJECT, FIXTURE_TAG, isFixtureProject, themeOf, themeProject } from "./storyProjects";
import { A11Y_THEMES } from "./a11yConfig";

test("reads_the_theme_back_from_a_project_name_with_or_without_the_browser", () => {
  assert.equal(themeOf(themeProject("light")), "light");
  assert.equal(themeOf(`${themeProject("dark")} (chromium)`), "dark");
  assert.equal(themeOf(`${FIXTURE_PROJECT} (chromium)`), null);
  assert.equal(themeOf("unit"), null);
});

test("knows_the_fixture_project_with_or_without_the_browser", () => {
  assert.equal(isFixtureProject(FIXTURE_PROJECT), true);
  assert.equal(isFixtureProject(`${FIXTURE_PROJECT} (chromium)`), true);
  assert.equal(isFixtureProject(`${themeProject("light")} (chromium)`), false);
});

// Storybook reads a story file's tags without running it, so the fixture
// story spells its tag out; this keeps that spelling and FIXTURE_TAG equal
test("the_fixture_story_is_tagged_with_FIXTURE_TAG", () => {
  const story = readFileSync(new URL("./A11yFixture.stories.tsx", import.meta.url), "utf8");
  assert.match(story, new RegExp(`tags: \\[[^\\]]*"${FIXTURE_TAG}"`));
});

// vitest.storybook.config.ts spells the names and themes out (it's type-checked
// apart from src); this keeps its copy equal to storyProjects.ts and the shared
// accessibility settings
test("the_story_test_config_uses_the_same_names", () => {
  const config = readFileSync(new URL("../../vitest.storybook.config.ts", import.meta.url), "utf8");
  assert.match(config, new RegExp(`STORY_THEMES = \\[${A11Y_THEMES.map((t) => `"${t}"`).join(", ")}\\]`));
  assert.match(config, new RegExp(`FIXTURE_TAG = "${FIXTURE_TAG}"`));
  assert.match(config, new RegExp(`FIXTURE_PROJECT = "${FIXTURE_PROJECT}"`));
  assert.match(config, /themeProject = \(theme: string\) => `storybook-\$\{theme\}`/);
  assert.equal(themeProject("light"), "storybook-light");
});
