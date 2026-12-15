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

/* Org settings › Branding & customization in a real browser, with the app's
 * CSS: its text passes WCAG AA on the cards in both themes.
 * OrgBranding.dom.test.tsx covers what shows. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { contrastRatio, setTheme, THEMES, token } from "@/test/browserColors";
import { OrgBranding } from "./OrgBranding";
import { PLACEHOLDER_PREVIEW_JOB, PLACEHOLDER_PROJECT_THEME, THEME_APPLIES_NOTE } from "@/features/branding";
import { ORG_BRANDING_PLACEHOLDER, type OrgBrandingContent } from "./orgBrandingPlaceholders";

/** The placeholder content with the branding store's placeholder org name. */
const CONTENT: OrgBrandingContent = { ...ORG_BRANDING_PLACEHOLDER, name: "Demo Lab" };

const noop = () => {};
const colorOf = (element: Element) => getComputedStyle(element).color;

for (const theme of THEMES) {
  // Behavior: on the cards' base-200, the titles, help text, field labels,
  // notes and the "Use the Prometheus logo" action all read at 4.5:1 or better.
  test(`the card text passes AA on the cards (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <div className="flex h-[900px] bg-base-100">
        <OrgBranding
          content={CONTENT}
          changedFields={[]}
          onNameChange={noop}
          onLogoFile={noop}
          onUseDefaultLogo={noop}
          onPresetChange={noop}
          onDiscard={noop}
          onSave={noop}
        />
      </div>,
    );
    const card = token("base-200");
    // The cards really are base-200, so the checks below compare against the right color
    expect(getComputedStyle(screen.getByRole("region", { name: "Org name" })).backgroundColor).toBe(card);

    const texts = [
      screen.getByRole("heading", { name: "Org name" }),
      screen.getByText(/^Shown on sign-in/),
      screen.getByText("Name", { selector: "label" }),
      screen.getByText("Preset", { selector: "p" }),
      screen.getByText(/^Custom… opens/),
      screen.getByRole("button", { name: "Use the Prometheus logo" }),
    ];
    for (const text of texts) {
      expect(contrastRatio(colorOf(text), card), text.textContent!).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Behavior: with an empty name, the error under the field reads at 4.5:1 on
  // the card, and the field's border turns the error color, 3:1 against the
  // card, so the invalid field stands out apart from the text.
  test(`the name error passes AA on the card (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <div className="flex h-[900px] bg-base-100">
        <OrgBranding
          content={{ ...CONTENT, name: "" }}
          changedFields={["Org name"]}
          nameError="Enter the org's name."
          onNameChange={noop}
          onLogoFile={noop}
          onUseDefaultLogo={noop}
          onPresetChange={noop}
          onDiscard={noop}
          onSave={noop}
        />
      </div>,
    );
    const card = token("base-200");
    const error = screen.getByText("Enter the org's name.");
    expect(colorOf(error)).toBe(token("error-ink"));
    expect(contrastRatio(colorOf(error), card)).toBeGreaterThanOrEqual(4.5);

    const field = getComputedStyle(screen.getByRole("textbox", { name: "Name" }));
    expect(contrastRatio(field.borderTopColor, card)).toBeGreaterThanOrEqual(3);
  });

  // Behavior: with Custom… picked, the color editor's labels and help read
  // at 4.5:1 on the card, as they do on Project settings' Theme card.
  test(`the Custom… color editor's text passes AA on the card (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <OrgBranding
        content={{ ...CONTENT, preset: "custom" }}
        changedFields={[]}
        onNameChange={noop}
        onLogoFile={noop}
        onUseDefaultLogo={noop}
        onPresetChange={noop}
        theme={{
          presets: [],
          preset: "custom",
          onPresetChange: noop,
          mode: theme,
          onModeChange: noop,
          colors: PLACEHOLDER_PROJECT_THEME[theme],
          onColorChange: noop,
          linked: true,
          onLinkedChange: noop,
          previewJob: PLACEHOLDER_PREVIEW_JOB,
          onResetToPreset: noop,
        }}
        onDiscard={noop}
        onSave={noop}
      />,
    );
    const card = token("base-200");
    for (const text of [
      screen.getByText("Colors for", { selector: "p" }),
      screen.getByText("Light and dark each get their own set."),
      // A locked status color's note, the smallest text the editor draws
      screen.getAllByText(/Passes the color check for this theme/)[0],
      screen.getByText(THEME_APPLIES_NOTE),
    ]) {
      expect(contrastRatio(colorOf(text), card), text.textContent!).toBeGreaterThanOrEqual(4.5);
    }
  });
}
