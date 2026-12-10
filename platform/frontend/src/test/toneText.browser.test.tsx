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
 * label in the tone's -text color, which passes on every surface, not the
 * tone itself (index.css). Button.browser.test.tsx covers buttons. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { setTheme, THEMES, token } from "./browserColors";

const TONES = ["primary", "secondary", "accent", "neutral", "info", "success", "warning", "error"];
const color = (text: string) => getComputedStyle(screen.getByText(text)).color;

for (const theme of THEMES) {
  // Behavior: outline, dash and soft badges and colored links use the
  // tone's -text for their label; a solid badge keeps its -content text.
  test(`badges and links show their tone as its -text color (${theme} theme)`, () => {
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
        expect(color(`${tone} ${style}`), `${tone} ${style}`).toBe(token(`${tone}-text`));
      }
      expect(color(`${tone} solid`), `${tone} solid`).toBe(token(`${tone}-content`));
      expect(color(`${tone} link`), `${tone} link`).toBe(token(`${tone}-text`));
    }
  });
}
