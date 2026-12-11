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
import { ORG_BRANDING_PLACEHOLDER } from "./orgBrandingPlaceholders";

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
          content={ORG_BRANDING_PLACEHOLDER}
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
}
