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
import { APP_STATUS_COLORS } from "./themeColors.ts";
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

// Behavior: unlocking a status color starts it at the app's own, so nothing
// changes until a color is picked; picking one makes the theme Custom and
// counts as a change to that set; locking drops it again. An edit to a
// locked one, or locking one already locked, is ignored.
test("unlocking, setting and locking a status color", () => {
  const unlocked = themeDraftReducer(start, { type: "unlock", tone: "warning" });
  expect(unlocked.draft.status?.dark?.warning).toBe(APP_STATUS_COLORS.dark.warning);
  expect(themeDraftReducer(unlocked, { type: "unlock", tone: "warning" })).toBe(unlocked);
  expect(changedThemeFields(unlocked)).toEqual([themeFieldLabel("dark")]);

  const set = themeDraftReducer(unlocked, { type: "status", tone: "warning", value: "#AA7700" });
  expect(set.draft.status?.dark?.warning).toBe("#AA7700");
  expect(set.draft.preset).toBe("custom");
  expect(themeDraftReducer(set, { type: "status", tone: "warning", value: "#AA7700" })).toBe(set);
  expect(themeDraftReducer(set, { type: "status", tone: "error", value: "#FF0000" })).toBe(set);

  const locked = themeDraftReducer(set, { type: "lock", tone: "warning" });
  expect(locked.draft.status?.dark).toEqual({});
  expect(themeDraftReducer(locked, { type: "lock", tone: "warning" })).toBe(locked);
  expect(changedThemeFields(locked)).toEqual([]);
});

// Behavior: a preset is a whole theme, so it locks every status color, and
// Reset with no preset picked puts back the saved theme's status colors.
test("a preset locks every status color, and Reset puts back the saved ones", () => {
  const withStatus: ThemeDraftState = {
    ...start,
    saved: { ...saved, status: { dark: { info: "#22AAFF" } } },
    draft: { ...saved, status: { dark: { info: "#22AAFF", error: "#FF0000" } } },
  };
  expect(themeDraftReducer(withStatus, { type: "reset" }).draft.status).toEqual({
    dark: { info: "#22AAFF" },
  });
  const graphite = themeDraftReducer(withStatus, {
    type: "preset",
    preset: "graphite",
    colors: PLACEHOLDER_PRESET_COLORS.graphite,
  });
  expect(graphite.draft.status).toBeUndefined();
  expect(themeDraftReducer(graphite, { type: "reset" }).draft.status).toBeUndefined();
  // Custom keeps the colors shown, status included
  expect(themeDraftReducer(withStatus, { type: "preset", preset: "custom" }).draft.status).toEqual(
    withStatus.draft.status,
  );
});

// Behavior: a suggestion applies to the set it's for, even off screen. For
// Page with Linked on, Panels and Lines follow; for Panels or Lines, Linked
// turns off in that set, since they can't be set while it's on.
test("a suggestion applies in its own set and keeps Linked's rule", () => {
  const page = themeDraftReducer(start, {
    type: "suggestion",
    mode: "dark",
    color: "page",
    value: "#101820",
  });
  expect(page.draft.colors.dark).toMatchObject({ page: "#101820", ...linkedBase("#101820", "dark") });
  expect(page.draft.linked.dark).toBe(true);
  expect(page.draft.preset).toBe("custom");

  const panels = themeDraftReducer(start, {
    type: "suggestion",
    mode: "dark",
    color: "panels",
    value: "#1E293B",
  });
  expect(panels.draft.colors.dark.panels).toBe("#1E293B");
  expect(panels.draft.linked.dark).toBe(false);

  const light = themeDraftReducer(start, {
    type: "suggestion",
    mode: "light",
    color: "lines",
    value: "#C0C8CC",
  });
  expect(light.mode).toBe("dark");
  expect(light.draft.colors.light.lines).toBe("#C0C8CC");
  expect(light.draft.linked.light).toBe(false);

  const status = themeDraftReducer(start, {
    type: "suggestion",
    mode: "dark",
    color: "warning",
    value: "#C89A00",
  });
  expect(status.draft.status?.dark?.warning).toBe("#C89A00");
});
