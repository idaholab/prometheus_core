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

/* StatusStrip in a real browser, with the app's CSS: each tone's colors in
 * both themes, the fixed height that keeps the tabs in place, and long text
 * cut off on one line (Figma StatusStrip 2395:1659). */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { StatusStrip, type StatusStripTone } from "./StatusStrip.tsx";

/** Each tone's border and fill, as tokens with a tint. */
const TONES: Record<StatusStripTone, { border: [string, number?]; fill: [string, number?] }> = {
  neutral: { border: ["base-content", 10], fill: ["base-200"] },
  success: { border: ["success", 35], fill: ["success", 8] },
  warning: { border: ["warning", 45], fill: ["warning", 8] },
  error: { border: ["error", 40], fill: ["error", 8] },
};
const tones = Object.keys(TONES) as StatusStripTone[];

for (const theme of THEMES) {
  // Behavior: each tone has its own faint fill and stronger border, and the
  // text stays the ordinary text color, so it reads whatever the tone.
  test(`each tone paints its own border and fill (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        {tones.map((tone) => (
          <StatusStrip key={tone} tone={tone} text={`Strip ${tone}`} icon={<svg />} />
        ))}
      </>,
    );

    for (const tone of tones) {
      const strip = getComputedStyle(screen.getByText(`Strip ${tone}`).parentElement!);
      expect(strip.borderTopColor, tone).toBe(token(...TONES[tone].border));
      expect(strip.backgroundColor, tone).toBe(token(...TONES[tone].fill));
      expect(getComputedStyle(screen.getByText(`Strip ${tone}`)).color, tone).toBe(token("base-content"));
    }
  });
}

// Behavior: the strip is 44px tall whatever it holds, with or without an
// action button, so the tabs under it start at the same place for every item.
test("is 44px tall with or without an action", () => {
  render(
    <>
      <StatusStrip tone="neutral" text="Plain" icon={<svg />} />
      <StatusStrip
        tone="warning"
        text="With action"
        icon={<svg />}
        action={
          <button type="button" className="btn btn-sm btn-warning">
            Review in Approval Queue
          </button>
        }
      />
    </>,
  );

  for (const text of ["Plain", "With action"]) {
    expect(screen.getByText(text).parentElement!.getBoundingClientRect().height, text).toBe(44);
  }
});

// Behavior: text too long for the strip stays on one line, cut off with an
// ellipsis, and the action stays in view at the end.
test("long text is cut off on one line, keeping the action in view", () => {
  const long = "Stage 2 of 3 · Radiation, Corrosion, Thermal in parallel · 1 of 3 done · ".repeat(4);
  render(
    <div style={{ width: 420 }}>
      <StatusStrip tone="neutral" text={long} icon={<svg />} action={<button type="button">Act</button>} />
    </div>,
  );
  const text = screen.getByText(long.trim());
  const strip = text.parentElement!.getBoundingClientRect();

  expect(getComputedStyle(text).textOverflow).toBe("ellipsis");
  expect(text.scrollWidth).toBeGreaterThan(text.clientWidth);
  expect(text.getBoundingClientRect().height).toBeLessThan(22);
  expect(screen.getByRole("button", { name: "Act" }).getBoundingClientRect().right).toBeLessThanOrEqual(
    strip.right,
  );
});
