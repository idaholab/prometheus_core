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

/* The sidebar header in a real browser, with the app's CSS: its small org
 * label and tagline pass WCAG AA on the sidebar in both themes.
 * BrandHeader.dom.test.tsx covers what shows. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { contrastRatio, setTheme, THEMES, token } from "@/test/browserColors";
import { BrandHeader } from "./BrandHeader";

const colorOf = (text: string) => getComputedStyle(screen.getByText(text)).color;

for (const theme of THEMES) {
  // Behavior: on the sidebar's base-200, the org label and the tagline both
  // read at 4.5:1 or better.
  test(`the org label and tagline pass AA on the sidebar (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <div className="bg-base-200">
        <BrandHeader collapsed={false} />
      </div>,
    );

    expect(contrastRatio(colorOf("INL"), token("base-200"))).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(colorOf("Core and plant design, microreactor"), token("base-200")),
    ).toBeGreaterThanOrEqual(4.5);
  });

  // Behavior: with no logo, the default mark sits on the strong primary tint.
  test(`the default mark is filled with the strong primary tint (${theme} theme)`, () => {
    setTheme(theme);
    render(<BrandHeader collapsed={false} />);
    expect(getComputedStyle(screen.getByTestId("brand-default-mark")).backgroundColor).toBe(
      token("tint-primary-strong"),
    );
  });
}
