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

/* useProjectThemeDraft on its own. The Branding tab checks contrast before
 * it calls onSave (ProjectBrandingTab.theme.dom.test.tsx), so this covers the
 * hook's own guard: a caller that skips that check still can't save a
 * failing theme. */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { resetSavedProjectTheme, savedProjectTheme } from "./projectThemeSession";
import { PLACEHOLDER_PROJECT_THEME } from "./themePlaceholders";
import { useProjectThemeDraft } from "./useProjectThemeDraft";

beforeEach(() => document.documentElement.setAttribute("data-theme", "dark"));

afterEach(() => {
  resetSavedProjectTheme();
  document.documentElement.removeAttribute("data-theme");
});

// Behavior: onSave keeps nothing while a color fails contrast, and the
// change stays unsaved.
test("onSave keeps nothing while a color fails contrast", () => {
  const { result } = renderHook(() => useProjectThemeDraft());
  act(() => result.current.onLinkedChange(false));
  act(() => result.current.onColorChange("panels", "#808080"));
  expect(result.current.contrastProblems).not.toHaveLength(0);

  act(() => result.current.onSave());
  expect(savedProjectTheme().colors.dark.panels).toBe(PLACEHOLDER_PROJECT_THEME.dark.panels);
  expect(result.current.changedFields).toEqual(["Theme (dark colors)"]);
});
