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

/* ColorField in a real browser, with the app's CSS: the row and tile sizes
 * from Figma G′.6, the hex in mono, the swatch in the color itself, text
 * contrast in both themes, and the focus ring. ColorField.dom.test.tsx covers
 * opening, typing and closing. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { contrastRatio, setTheme, THEMES, token } from "@/test/browserColors";
import { ColorField } from "./ColorField.tsx";

const px = (value: string) => Number.parseFloat(value);

// Behavior: a row is 38px tall with a 24px swatch at its left painted in the
// color, and the hex is in mono, as in Figma.
test("a row is 38px with a 24px swatch and a mono hex", () => {
  render(
    <div style={{ width: 331 }}>
      <ColorField label="Primary" value="#0E7490" onChange={() => {}} />
    </div>,
  );
  const row = screen.getByRole("button");
  const swatch = screen.getByTestId("swatch").getBoundingClientRect();

  expect(row.getBoundingClientRect().height).toBe(38);
  expect(swatch.width).toBe(24);
  expect(swatch.height).toBe(24);
  expect(getComputedStyle(screen.getByTestId("swatch")).backgroundColor).toBe("rgb(14, 116, 144)");
  expect(getComputedStyle(screen.getByText("#0E7490")).fontFamily).toMatch(/mono/i);
});

// Behavior: three tiles share a row evenly, each with a 28px swatch across
// its width and the hex in mono.
test("tiles share a row, with a full-width 28px swatch", () => {
  render(
    <div style={{ width: 331, display: "flex", gap: 6 }}>
      <ColorField layout="tile" label="Page" value="#0B1416" onChange={() => {}} />
      <ColorField layout="tile" label="Panels" value="#081012" onChange={() => {}} />
      <ColorField layout="tile" label="Lines" value="#050B0C" onChange={() => {}} />
    </div>,
  );
  const tiles = screen.getAllByRole("button").map((tile) => tile.getBoundingClientRect().width);
  const swatch = screen.getAllByTestId("swatch")[0].getBoundingClientRect();
  const tile = screen.getAllByRole("button")[0].getBoundingClientRect();

  expect(tiles[0]).toBeCloseTo(tiles[2], 0);
  expect(swatch.height).toBe(28);
  expect(swatch.width).toBe(tile.width - 18); // 8px padding and a 1px border each side
  expect(getComputedStyle(screen.getByText("0B1416")).fontFamily).toMatch(/mono/i);
});

for (const theme of THEMES) {
  // Behavior: every piece of text reads at 4.5:1 on the field's surface, in
  // rows and tiles, enabled and disabled.
  test(`its text passes contrast (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        <ColorField label="Primary" value="#0E7490" onChange={() => {}} description="Used on buttons." />
        <ColorField layout="tile" label="Panels" value="#081012" onChange={() => {}} disabled />
      </>,
    );
    const surface = token("base-100");
    for (const text of ["Primary", "#0E7490", "Panels", "081012"]) {
      expect(contrastRatio(getComputedStyle(screen.getByText(text)).color, surface)).toBeGreaterThanOrEqual(
        4.5,
      );
    }
    // The description sits on the page behind the field
    expect(
      contrastRatio(getComputedStyle(screen.getByText("Used on buttons.")).color, token("base-200")),
    ).toBeGreaterThanOrEqual(4.5);
  });
}

for (const theme of THEMES) {
  // Behavior: Tab reaches the field and draws the primary mark focus ring;
  // the error text reads at 4.5:1 on the panel.
  test(`keyboard focus shows a ring, and the error reads (${theme} theme)`, async () => {
    setTheme(theme);
    render(<ColorField label="Primary" value="#0E7490" onChange={() => {}} />);

    await userEvent.keyboard("{Tab}");
    const row = screen.getByRole("button");
    expect(row).toHaveFocus();
    expect(getComputedStyle(row).outlineColor).toBe(token("primary-mark"));
    expect(px(getComputedStyle(row).outlineWidth)).toBe(2);

    await userEvent.keyboard("{Enter}");
    await userEvent.fill(screen.getByRole("textbox", { name: "Hex value" }), "nope");
    await userEvent.keyboard("{Enter}");
    const panel = getComputedStyle(screen.getByRole("dialog")).backgroundColor;
    const error = getComputedStyle(screen.getByRole("alert")).color;
    expect(contrastRatio(error, panel)).toBeGreaterThanOrEqual(4.5);
  });
}
