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

/* Avatar in a real browser, with the app's CSS: each size and shape matches
 * the Figma Avatar component, and the initials pass contrast in both themes.
 * Avatar.dom.test.tsx covers what shows. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { contrastRatio, layered, setTheme, THEMES, token } from "@/test/browserColors";
import { Avatar, type AvatarSize } from "./Avatar.tsx";

const px = (value: string) => Number.parseFloat(value);

/** Figma Avatar: the square's corner radius and the initials' type at each size. */
const FIGMA: Record<AvatarSize, { radius: number; fontSize: number; lineHeight: number }> = {
  28: { radius: 6, fontSize: 11, lineHeight: 14 },
  32: { radius: 6, fontSize: 11, lineHeight: 14 },
  36: { radius: 8, fontSize: 13, lineHeight: 17 },
  48: { radius: 10, fontSize: 14, lineHeight: 18 },
};
const SIZES = Object.keys(FIGMA).map(Number) as AvatarSize[];

// Behavior: each size is that many px square, the square's corners match
// Figma, the round one is a circle, and the initials are semibold in the
// size's type style.
test.each(SIZES)("a %ipx avatar matches Figma in both shapes", (size) => {
  render(
    <>
      <Avatar name="INL" size={size} />
      <Avatar name="Elena Voss" size={size} shape="round" />
    </>,
  );
  const square = getComputedStyle(screen.getByRole("img", { name: "INL" }));
  const round = getComputedStyle(screen.getByRole("img", { name: "Elena Voss" }));

  for (const style of [square, round]) {
    expect(px(style.width)).toBe(size);
    expect(px(style.height)).toBe(size);
    expect(px(style.fontSize)).toBe(FIGMA[size].fontSize);
    expect(px(style.lineHeight)).toBe(FIGMA[size].lineHeight);
    expect(Number(style.fontWeight)).toBe(600);
  }
  expect(px(square.borderTopLeftRadius)).toBe(FIGMA[size].radius);
  expect(px(round.borderTopLeftRadius)).toBeGreaterThanOrEqual(size / 2);
});

// Behavior: a logo fills the whole mark, cropped to its shape.
test("a logo fills the mark", () => {
  const logo =
    "data:image/svg+xml," +
    encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="20"/>');
  render(<Avatar name="Thermal Lab" src={logo} size={48} />);
  const image = getComputedStyle(screen.getByRole("img", { name: "Thermal Lab" }));

  expect(px(image.width)).toBe(48);
  expect(px(image.height)).toBe(48);
  expect(image.objectFit).toBe("cover");
  expect(px(image.borderTopLeftRadius)).toBe(10);
});

for (const theme of THEMES) {
  // Behavior: initials sit on the primary tint with the default line (Figma
  // tint/accent-indigo-a100 and tint/base-content-a120) in the ordinary text
  // color, which passes 4.5:1 on every surface the mark sits on.
  test(`the initials are on a faint tint and pass contrast (${theme} theme)`, () => {
    setTheme(theme);
    render(<Avatar name="Research & Development" />);
    const mark = getComputedStyle(screen.getByRole("img"));

    expect(mark.backgroundColor).toBe(token("tint-primary"));
    expect(mark.borderTopColor).toBe(token("line"));
    expect(mark.color).toBe(token("base-content"));
    for (const surface of ["base-100", "base-200", "base-300"]) {
      // The tint painted over the surface, as the page shows it
      const tinted = layered(token(surface), token("tint-primary"));
      expect(contrastRatio(mark.color, tinted), surface).toBeGreaterThanOrEqual(4.5);
    }
  });
}

/** The atom's size at each avatar size: 18 in 32, as the sidebar's default mark draws it. */
const MARK_ICON: Record<AvatarSize, number> = { 28: 16, 32: 18, 36: 20, 48: 26 };

// Behavior: the mark fallback keeps each size's box and corners, with the
// atom scaled to it.
test.each(SIZES)("a %ipx mark keeps its size and corners", (size) => {
  render(<Avatar name="INL" size={size} fallback="mark" />);
  const mark = screen.getByRole("img", { name: "INL" });
  const style = getComputedStyle(mark);

  expect(px(style.width)).toBe(size);
  expect(px(style.height)).toBe(size);
  expect(px(style.borderTopLeftRadius)).toBe(FIGMA[size].radius);
  expect(mark.querySelector("svg")).toHaveAttribute("width", String(MARK_ICON[size]));
});

for (const theme of THEMES) {
  // Behavior: the mark is drawn as the sidebar's default mark: the atom in
  // accent on the strong primary tint, with a primary border.
  test(`the mark is the accent atom on the strong primary tint (${theme} theme)`, () => {
    setTheme(theme);
    render(<Avatar name="Research & Development" fallback="mark" />);
    const mark = getComputedStyle(screen.getByRole("img"));

    expect(mark.backgroundColor).toBe(token("tint-primary-strong"));
    expect(mark.borderTopColor).toBe(token("primary"));
    expect(mark.color).toBe(token("accent"));
  });
}
