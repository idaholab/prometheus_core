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

/* The Theme card's edit rules, apart from React. */
import { expect, test } from "vitest";
import { linkedBase } from "./linkedBase.ts";
import {
  changedThemeFields,
  themeDraftReducer,
  themeFieldLabel,
  type ThemeDraftState,
} from "./themeDraft.ts";
import { PLACEHOLDER_PRESET_COLORS, PLACEHOLDER_PROJECT_THEME } from "./themePlaceholders.ts";
import type { ProjectTheme } from "./themeTypes.ts";

const saved: ProjectTheme = {
  preset: "custom",
  linked: { dark: true, light: false },
  colors: PLACEHOLDER_PROJECT_THEME,
};
const start: ThemeDraftState = { saved, draft: saved, mode: "dark" };

// Behavior: a color edit that changes nothing is no edit, and a real one
// switches the preset to Custom.
test("an edit that changes nothing is ignored, and a real one makes it Custom", () => {
  const graphite = themeDraftReducer(start, {
    type: "preset",
    preset: "graphite",
    colors: PLACEHOLDER_PRESET_COLORS.graphite,
  });
  const same = themeDraftReducer(graphite, { type: "color", key: "primary", value: "#64748B" });
  expect(same).toBe(graphite);
  const edited = themeDraftReducer(graphite, { type: "color", key: "primary", value: "#000000" });
  expect(edited.draft.preset).toBe("custom");
});

// Behavior: while Linked is on, Panels and Lines can't be set directly.
test("Panels and Lines can't be set while Linked is on", () => {
  expect(themeDraftReducer(start, { type: "color", key: "panels", value: "#123456" })).toBe(start);
  expect(themeDraftReducer(start, { type: "color", key: "lines", value: "#123456" })).toBe(start);
});

// Behavior: Linked is per set: Light's is off here, so its Page moves
// nothing else and its Panels can be set.
test("Linked is per set", () => {
  const light = themeDraftReducer(start, { type: "mode", mode: "light" });
  const paged = themeDraftReducer(light, { type: "color", key: "page", value: "#FFFFFF" });
  expect(paged.draft.colors.light.panels).toBe(PLACEHOLDER_PROJECT_THEME.light.panels);
  const panels = themeDraftReducer(paged, { type: "color", key: "panels", value: "#EEEEEE" });
  expect(panels.draft.colors.light.panels).toBe("#EEEEEE");
  const dark = themeDraftReducer(start, { type: "color", key: "page", value: "#0F172A" });
  expect(dark.draft.colors.dark).toMatchObject(linkedBase("#0F172A", "dark"));
});

// Behavior: the save bar lists a changed preset, even one that changes no
// color, then each set whose colors or its Linked switch differ from the
// saved theme. Going back to the saved preset drops the entry.
test("the save bar lists a changed preset and each set whose colors or Linked switch changed", () => {
  expect(changedThemeFields(start)).toEqual([]);
  const graphite = themeDraftReducer(start, {
    type: "preset",
    preset: "graphite",
    colors: start.draft.colors,
  });
  expect(changedThemeFields(graphite)).toEqual(["Theme preset"]);
  const back = themeDraftReducer(graphite, { type: "preset", preset: start.saved.preset });
  expect(changedThemeFields(back)).toEqual([]);
  const unlinked = themeDraftReducer(start, { type: "linked", linked: false });
  expect(changedThemeFields(unlinked)).toEqual(["Theme (dark colors)"]);
  expect(themeFieldLabel("light")).toBe("Theme (light colors)");
});

// Behavior: saved makes the draft the saved theme, and discard goes back to it.
test("saved and discard move between the draft and the saved theme", () => {
  const edited = themeDraftReducer(start, { type: "color", key: "accent", value: "#000000" });
  expect(themeDraftReducer(edited, { type: "discard" }).draft).toBe(saved);
  const kept = themeDraftReducer(edited, { type: "saved" });
  expect(kept.saved).toBe(edited.draft);
  expect(changedThemeFields(kept)).toEqual([]);
});

// Behavior: "Reset to preset" goes back to the last preset picked, with its
// colors, or to the saved theme when no preset was picked yet.
test("Reset to preset goes back to the last preset picked, or to the saved theme", () => {
  const edited = themeDraftReducer(start, { type: "color", key: "panels", value: "#808080" });
  const unlinked = themeDraftReducer(edited, { type: "linked", linked: false });
  const reset = themeDraftReducer(unlinked, { type: "reset" });
  expect(reset.draft).toEqual(saved);

  const graphite = themeDraftReducer(start, {
    type: "preset",
    preset: "graphite",
    colors: PLACEHOLDER_PRESET_COLORS.graphite,
  });
  // Custom keeps the colors and doesn't change what Reset goes back to
  const custom = themeDraftReducer(graphite, { type: "preset", preset: "custom" });
  const changed = themeDraftReducer(custom, { type: "color", key: "accent", value: "#FFFFFF" });
  const back = themeDraftReducer(changed, { type: "reset" });
  expect(back.draft.preset).toBe("graphite");
  expect(back.draft.colors).toBe(PLACEHOLDER_PRESET_COLORS.graphite);
});
