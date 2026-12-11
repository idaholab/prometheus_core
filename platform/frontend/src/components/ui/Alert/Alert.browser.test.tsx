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

/* Alert in a real browser: each tone paints its own tint, icon and title, in
 * both themes, and the text passes contrast on its background. What it shows
 * and announces is in Alert.dom.test.tsx. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { contrastRatio, cssColor, setTheme, THEMES, token } from "@/test/browserColors";
import { Alert, type AlertTone } from "./Alert.tsx";

const TONES: AlertTone[] = ["info", "success", "warning", "error"];

/** The page surfaces an alert sits on. */
const SURFACES = ["base-100", "base-200", "base-300"];

/** What the page paints under the text: the tone's 12% tint on the solid
 * base-100 layer. */
const tint = (tone: AlertTone) =>
  cssColor(`color-mix(in oklab, var(--color-${tone}) 12%, var(--color-base-100))`);

/** The tinted box of the alert a piece of text is in, and the solid layer under it. */
const boxOf = (text: string) => screen.getByText(text).closest(".border") as HTMLElement;
const layerOf = (text: string) => boxOf(text).parentElement!;

for (const theme of THEMES) {
  // Behavior: each tone has a faint tint and border of its color on a solid
  // base-100 layer, its icon in the tone's -mark and its title in the tone's
  // -text; the message stays in the body color.
  test(`each tone paints its own colors (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        {TONES.map((tone) => (
          <Alert key={tone} tone={tone} title={`Title ${tone}`} announce={false}>
            {`Message ${tone}`}
          </Alert>
        ))}
      </>,
    );

    for (const tone of TONES) {
      const box = boxOf(`Title ${tone}`);
      const style = getComputedStyle(box);
      expect(style.backgroundColor, tone).toBe(token(tone, 12));
      expect(style.borderTopColor, tone).toBe(token(tone, 50));
      expect(getComputedStyle(layerOf(`Title ${tone}`)).backgroundColor, tone).toBe(token("base-100"));
      expect(getComputedStyle(box.querySelector("svg")!).color, tone).toBe(token(`${tone}-mark`));
      expect(getComputedStyle(screen.getByText(`Title ${tone}`)).color, tone).toBe(token(`${tone}-text`));
      expect(getComputedStyle(screen.getByText(`Message ${tone}`)).color, tone).toBe(token("base-content"));
    }
  });

  // Behavior: on its tint the title and message pass 4.5:1 and the icon 3:1
  // (WCAG 2.1 AA). The layer under the tint is solid base-100, so the page
  // surface under the alert doesn't change that.
  test(`the text passes contrast on any surface (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        {SURFACES.map((surface) => (
          <div key={surface} style={{ background: `var(--color-${surface})` }}>
            <Alert tone="info" title={`On ${surface}`} />
          </div>
        ))}
      </>,
    );
    for (const surface of SURFACES) {
      expect(getComputedStyle(layerOf(`On ${surface}`)).backgroundColor, surface).toBe(token("base-100"));
    }
    for (const tone of TONES) {
      const back = tint(tone);
      expect(contrastRatio(token(`${tone}-text`), back), tone).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(token(`${tone}-mark`), back), tone).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(token("base-content"), back), tone).toBeGreaterThanOrEqual(4.5);
    }
  });
}

// Behavior: the box uses the Figma type (13/17), padding (12 by 14) and radius.
test("matches the Figma size", () => {
  render(<Alert tone="info">Message</Alert>);
  const style = getComputedStyle(boxOf("Message"));

  expect(style.fontSize).toBe("13px");
  expect(style.lineHeight).toBe("17px");
  expect(style.paddingTop).toBe("12px");
  expect(style.paddingLeft).toBe("14px");
  expect(style.borderTopLeftRadius).toBe("8px");
});
