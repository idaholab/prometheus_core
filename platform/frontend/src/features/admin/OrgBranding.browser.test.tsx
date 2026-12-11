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
import { ORG_BRANDING_PLACEHOLDER, type OrgBrandingContent } from "./orgBrandingPlaceholders";

/** The placeholder content with the branding store's placeholder org name. */
const CONTENT: OrgBrandingContent = { ...ORG_BRANDING_PLACEHOLDER, name: "INL" };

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
      screen.getByText(/^Custom… will open/),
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
    expect(colorOf(error)).toBe(token("error-text"));
    expect(contrastRatio(colorOf(error), card)).toBeGreaterThanOrEqual(4.5);

    const field = getComputedStyle(screen.getByRole("textbox", { name: "Name" }));
    expect(contrastRatio(field.borderTopColor, card)).toBeGreaterThanOrEqual(3);
  });

  // Behavior: the disabled Custom… chip keeps readable text (4.5:1 on its
  // chip), so it's seen as there, only not available yet.
  test(`the disabled Custom… chip stays readable (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <OrgBranding
        content={CONTENT}
        changedFields={[]}
        onNameChange={noop}
        onLogoFile={noop}
        onUseDefaultLogo={noop}
        onPresetChange={noop}
        onDiscard={noop}
        onSave={noop}
      />,
    );
    const chip = getComputedStyle(screen.getByRole("radio", { name: "Custom…" }).closest("label")!);
    expect(chip.color).toBe(token("content-subtle"));
    expect(contrastRatio(chip.color, chip.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  });
}
