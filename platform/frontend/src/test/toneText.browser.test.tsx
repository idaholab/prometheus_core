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

/* DaisyUI components that show a tone as text, in a real browser with the
 * app's CSS: outline, dash and soft badges, and colored links. Each draws its
 * label in the tone's -ink color, which passes on every surface, not the
 * tone itself (index.css). Progress bars, ranges and checked toggles are
 * marks, drawn in the tone's -mark color, which passes 3:1 where the tone
 * itself doesn't. Button.browser.test.tsx covers buttons. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { contrastRatio, cssColor, setTheme, THEMES, token } from "./browserColors";

const TONES = ["primary", "secondary", "accent", "neutral", "info", "success", "warning", "error"];
/** Accent is decorative, so it has no -ink or -mark of its own: its label or mark reads in primary's. */
const own = (tone: string) => (tone === "accent" ? "primary" : tone);
const color = (text: string) => getComputedStyle(screen.getByText(text)).color;

for (const theme of THEMES) {
  // Behavior: outline, dash and soft badges and colored links use the
  // tone's -ink for their label; a solid badge keeps its -content text.
  test(`badges and links show their tone as its -ink color (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        {TONES.map((tone) => (
          <div key={tone}>
            {["outline", "dash", "soft"].map((style) => (
              <span key={style} className={`badge badge-${tone} badge-${style}`}>
                {`${tone} ${style}`}
              </span>
            ))}
            <span className={`badge badge-${tone}`}>{`${tone} solid`}</span>
            <a href="#x" className={`link link-${tone}`}>{`${tone} link`}</a>
          </div>
        ))}
      </>,
    );
    for (const tone of TONES) {
      for (const style of ["outline", "dash", "soft"]) {
        expect(color(`${tone} ${style}`), `${tone} ${style}`).toBe(token(`${own(tone)}-ink`));
      }
      expect(color(`${tone} solid`), `${tone} solid`).toBe(token(`${tone}-content`));
      expect(color(`${tone} link`), `${tone} link`).toBe(token(`${own(tone)}-ink`));
    }
  });
}

for (const theme of THEMES) {
  // Behavior: a progress bar, a range and a checked toggle in a tone draw it
  // in the tone's -mark color, and an inline dot class gives the same color.
  test(`progress bars, ranges, toggles and dots show their tone as its -mark color (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        {TONES.map((tone) => (
          <div key={tone}>
            <progress
              aria-label={`${tone} progress`}
              className={`progress progress-${tone}`}
              value={50}
              max={100}
            />
            <input aria-label={`${tone} range`} type="range" className={`range range-${tone}`} readOnly />
            <input
              aria-label={`${tone} toggle`}
              type="checkbox"
              className={`toggle toggle-${tone}`}
              checked
              readOnly
            />
            {tone !== "accent" && <span data-testid={`${tone} dot`} className={`bg-${tone}-mark`} />}
          </div>
        ))}
      </>,
    );
    const style = (label: string) => getComputedStyle(screen.getByLabelText(label));
    for (const tone of TONES) {
      const mark = token(`${own(tone)}-mark`);
      expect(style(`${tone} progress`).color, `${tone} progress`).toBe(mark);
      expect(style(`${tone} range`).color, `${tone} range`).toBe(mark);
      expect(cssColor(style(`${tone} toggle`).getPropertyValue("--input-color")), `${tone} toggle`).toBe(
        mark,
      );
      // Accent has no bg-accent-mark: a meaningful dot is never decorative
      if (tone !== "accent") {
        expect(getComputedStyle(screen.getByTestId(`${tone} dot`)).backgroundColor, `${tone} dot`).toBe(mark);
      }
    }
  });
}

// The surfaces a mark sits on: the page, a panel, a raised row, and a menu
const SURFACES = {
  "base-100": () => token("base-100"),
  "base-200": () => token("base-200"),
  "base-300": () => token("base-300"),
  menu: () => cssColor("color-mix(in oklab, var(--color-base-content) 5%, var(--color-base-100))"),
};

for (const theme of THEMES) {
  // Behavior: every tone's -mark passes 3:1 (WCAG 2.1 AA for a part of the UI)
  // on every surface, where the raw tone doesn't always: dark primary and
  // light info, success and warning fall short.
  test(`every tone's mark color passes 3:1 on every surface (${theme} theme)`, () => {
    setTheme(theme);
    for (const tone of TONES) {
      for (const [surface, color] of Object.entries(SURFACES)) {
        expect(
          contrastRatio(token(`${own(tone)}-mark`), color()),
          `${own(tone)}-mark (for ${tone}) on ${surface}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });
}

// Behavior: the raw tone isn't enough for a mark, which is why -mark exists.
test("a raw tone fails 3:1 as a mark where its -mark passes", () => {
  setTheme("light");
  expect(contrastRatio(token("success"), token("base-100"))).toBeLessThan(3);
  setTheme("dark");
  expect(contrastRatio(token("primary"), token("base-200"))).toBeLessThan(3);
});
