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

/* Branding & customization in a real browser, with the app's CSS: every line
 * of text on the cards passes WCAG AA, and the inputs' edges and focus rings
 * pass 3:1, in both themes. BrandingTab.dom.test.tsx covers what shows. */
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { Branding } from "@/features/shell";
import { contrastRatio, setTheme, THEMES, token } from "@/test/browserColors";
import {
  PLACEHOLDER_PREVIEW_JOB,
  PLACEHOLDER_PROJECT_THEME,
  PLACEHOLDER_THEME_PRESETS,
} from "./branding/themePlaceholders";
import { BrandingTab } from "./BrandingTab";
import {
  EMPTY_NAME_ERROR,
  LONG_SHORT_NAME_ERROR,
  type ProjectBrandingErrors,
} from "./useProjectBrandingDraft";

const BRANDING: Branding = {
  projectName: "Reactor Design",
  projectShortName: "RD",
  projectTagline: "Core and plant design, microreactor",
  projectLogoUrl: null,
  orgName: "Demo Lab",
  orgLogoUrl: null,
};

/** The Theme card's props: the placeholder project theme, passing. */
const THEME = {
  presets: PLACEHOLDER_THEME_PRESETS,
  preset: "custom",
  mode: "dark" as const,
  colors: PLACEHOLDER_PROJECT_THEME.dark,
  linked: true,
  previewJob: PLACEHOLDER_PREVIEW_JOB,
  contrastProblems: [],
  onPresetChange: () => {},
  onModeChange: () => {},
  onColorChange: () => {},
  onLinkedChange: () => {},
  onResetToPreset: () => {},
  onUseOrgTheme: () => {},
};

const HANDLERS = {
  onChange: vi.fn(),
  onLogoFile: vi.fn(),
  onUseOrgLogo: vi.fn(),
  onDiscard: vi.fn(),
  onSave: vi.fn(),
};

beforeEach(async () => {
  // Wide enough for On this page, which hides below 1024px
  await page.viewport(1280, 900);
});

afterEach(async () => {
  await page.viewport(414, 896);
});

const colorOf = (element: Element) => getComputedStyle(element).color;

function renderTab(errors: ProjectBrandingErrors = {}) {
  render(
    <div className="bg-base-100">
      <BrandingTab branding={BRANDING} errors={errors} theme={THEME} changedFields={[]} {...HANDLERS} />
    </div>,
  );
}

/** Text in the cards, and the surface it sits on. */
const CARD_TEXT = [
  "Name",
  "Shown at the top of the sidebar and in the browser tab, inside this project.",
  "Project name",
  "Up to 6 characters. Used where space is tight: the collapsed rail and the browser tab.",
  "Preview",
  "Logo",
  "Use the org logo",
];

for (const theme of THEMES) {
  // Behavior: headings, help, labels, hints and the per-item link all read at
  // 4.5:1 or better on the card.
  test(`card text passes AA (${theme} theme)`, () => {
    setTheme(theme);
    renderTab();

    for (const text of CARD_TEXT) {
      const element = screen.getAllByText(text, { selector: "h2, p, label, figcaption, button" })[0];
      expect(contrastRatio(colorOf(element), token("base-200")), text).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Behavior: the preview is the sidebar's width, so a name truncates in it
  // where the sidebar's header does.
  test(`the preview is as wide as the sidebar header (${theme} theme)`, () => {
    setTheme(theme);
    renderTab();
    const box = screen.getByRole("figure").querySelector("figcaption + div") as HTMLElement;
    const header = box.firstElementChild as HTMLElement;
    // LeftPanel's w-64 aside, less its 1px right border
    expect(header.clientWidth).toBe(255);
  });

  // Behavior: the preview's org label and tagline read at 4.5:1 or better on
  // the preview's surface, as they do on the sidebar.
  test(`the preview's small text passes AA (${theme} theme)`, () => {
    setTheme(theme);
    renderTab();
    // The box inside the figure, under its caption, is what has the surface color
    const preview = screen.getByRole("figure").querySelector("figcaption + div") as HTMLElement;
    const surface = getComputedStyle(preview).backgroundColor;

    for (const text of ["Demo Lab", "Core and plant design, microreactor"]) {
      const element = [...preview.querySelectorAll("p")].find((p) => p.textContent === text)!;
      expect(contrastRatio(colorOf(element), surface), text).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Behavior: a field's error reads at 4.5:1 on the card, and the field's
  // edge turns the error color, which stands out 3:1 from the card.
  test(`field errors read clearly (${theme} theme)`, () => {
    setTheme(theme);
    renderTab({ projectName: EMPTY_NAME_ERROR, projectShortName: LONG_SHORT_NAME_ERROR });

    for (const text of [EMPTY_NAME_ERROR, LONG_SHORT_NAME_ERROR]) {
      expect(contrastRatio(colorOf(screen.getByText(text)), token("base-200")), text).toBeGreaterThanOrEqual(
        4.5,
      );
    }
    const input = screen.getByRole("textbox", { name: "Project name" });
    expect(contrastRatio(getComputedStyle(input).borderTopColor, token("base-200"))).toBeGreaterThanOrEqual(
      3,
    );
  });

  // Behavior: an input's text reads at 4.5:1, and tabbing to it shows a focus
  // ring that stands out 3:1 from the card.
  test(`inputs read clearly and show focus (${theme} theme)`, async () => {
    setTheme(theme);
    renderTab();
    const input = screen.getByRole("textbox", { name: "Project name" });
    const surface = getComputedStyle(input).backgroundColor;

    expect(contrastRatio(colorOf(input), surface)).toBeGreaterThanOrEqual(4.5);

    input.focus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}{Tab}");
    expect(input).toHaveFocus();
    const style = getComputedStyle(input);
    expect(style.outlineStyle).toBe("solid");
    expect(contrastRatio(style.outlineColor, token("base-200"))).toBeGreaterThanOrEqual(3);
  });
}
