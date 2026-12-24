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

/* Toggle in a real browser, with the app's CSS: its size, what on and off
 * paint in each theme, that both read on every surface, and the focus ring.
 * Toggle.dom.test.tsx covers names, states and clicks. */
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { contrastRatio, setTheme, THEMES, token } from "@/test/browserColors";
import { Toggle } from "./Toggle.tsx";

const px = (value: string) => Number.parseFloat(value);
const thumb = (name: string) => getComputedStyle(screen.getByRole("switch", { name }), "::before");
const track = (name: string) => getComputedStyle(screen.getByRole("switch", { name }));

beforeEach(() => setTheme("dark"));

// Behavior: the switch is a 36 × 20 pill with a 16px thumb, and its label is
// 13px text 8px from it (Figma Toggle).
test("is 36 × 20 with a 16px thumb and a 13px label 8px away", () => {
  render(<Toggle label="Linked" />);
  const box = screen.getByRole("switch", { name: "Linked" }).getBoundingClientRect();
  const label = screen.getByText("Linked");

  expect(box.width).toBe(36);
  expect(box.height).toBe(20);
  expect(px(thumb("Linked").width)).toBe(16);
  expect(px(thumb("Linked").height)).toBe(16);
  expect(px(track("Linked").borderTopLeftRadius)).toBeGreaterThanOrEqual(10);
  expect(px(getComputedStyle(label).fontSize)).toBe(13);
  expect(label.getBoundingClientRect().left - box.right).toBe(8);
});

for (const theme of THEMES) {
  // Behavior: on is a primary-mark track with a base-100 thumb, off a neutral
  // track with a neutral-content thumb, and a disabled one keeps its thumb
  // filled, whether it's on or off. The label is the ordinary text color.
  test(`on, off and disabled paint their colors (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        <Toggle label="On" defaultChecked />
        <Toggle label="Off" />
        <Toggle label="Disabled" disabled />
        <Toggle label="Disabled on" disabled defaultChecked />
      </>,
    );

    expect(track("On").backgroundColor).toBe(token("primary-mark"));
    expect(track("On").borderTopColor).toBe(token("primary-mark"));
    expect(thumb("On").backgroundColor).toBe(token("base-100"));
    expect(track("Off").backgroundColor).toBe(token("neutral"));
    expect(thumb("Off").backgroundColor).toBe(token("neutral-content"));
    expect(thumb("Disabled").backgroundColor).toBe(token("neutral-content"));
    expect(thumb("Disabled on").backgroundColor).toBe(token("base-100"));
    expect(getComputedStyle(screen.getByText("On")).color).toBe(token("base-content"));
  });

  // Behavior: the thumb stands out from its track (3:1), the on track stands
  // out from every surface, and so does the off switch: its dark track in
  // the light theme, its light thumb in the dark one.
  test(`on and off read on every surface (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        <Toggle label="On" defaultChecked />
        <Toggle label="Off" />
      </>,
    );

    expect(contrastRatio(thumb("On").backgroundColor, track("On").backgroundColor)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(thumb("Off").backgroundColor, track("Off").backgroundColor)).toBeGreaterThanOrEqual(
      3,
    );
    for (const surface of ["base-100", "base-200", "base-300"]) {
      expect(contrastRatio(track("On").backgroundColor, token(surface)), surface).toBeGreaterThanOrEqual(3);
      const off = Math.max(
        contrastRatio(track("Off").backgroundColor, token(surface)),
        contrastRatio(thumb("Off").backgroundColor, token(surface)),
      );
      expect(off, surface).toBeGreaterThanOrEqual(3);
    }
  });

  // Behavior: focus from the keyboard draws a primary-mark ring around the
  // switch, on or off.
  test(`keyboard focus shows a primary-mark ring (${theme} theme)`, async () => {
    setTheme(theme);
    render(
      <>
        <Toggle label="Off" />
        <Toggle label="On" defaultChecked />
      </>,
    );

    for (const name of ["Off", "On"]) {
      await userEvent.keyboard("{Tab}");
      expect(screen.getByRole("switch", { name })).toHaveFocus();
      expect(track(name).outlineStyle).toBe("solid");
      expect(track(name).outlineColor).toBe(token("primary-mark"));
    }
  });
}
