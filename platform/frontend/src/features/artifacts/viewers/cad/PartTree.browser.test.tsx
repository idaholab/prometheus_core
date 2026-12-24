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

/* The CAD part tree's colour swatches in Chromium, with the app's CSS: a part the file
 * colours shows a swatch painted in that colour, read as linear RGB as occt-import-js gives
 * it, and an unstyled part shows none. CadViewerElement.dom.test.tsx covers the rows and eyes. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { layered, TRANSPARENT } from "@/test/browserColors";
import type { CadMesh } from "./cadModel";
import { PartTree } from "./PartTree";

const part = (name: string, color: CadMesh["color"]): CadMesh => ({
  name,
  color,
  positions: new Float32Array(9),
  normals: null,
  indices: new Uint32Array(3),
});

/** What sits left of a row's name: its swatch, or the spacer of a row with no chevron. */
const leftOfName = (name: string) => screen.getByText(name).previousElementSibling as HTMLElement;

test("a coloured part shows a swatch in its linear RGB colour, and an unstyled part shows none", () => {
  render(
    <PartTree
      root={{ name: "bracket", meshes: [0, 1], children: [] }}
      meshes={[part("plate", [1, 0.5, 0]), part("bolt", null)]}
      visible={[true, true]}
      fileName="bracket.step"
      onToggle={() => {}}
    />,
  );

  // Linear 0.5 is sRGB 188, not 128.
  const [r, g, b] = (layered(getComputedStyle(leftOfName("plate")).backgroundColor).match(/\d+/g) ?? []).map(
    Number,
  );
  expect(r).toBe(255);
  expect(Math.abs(g - 188), `green ${g}`).toBeLessThanOrEqual(1);
  expect(b).toBe(0);

  expect(getComputedStyle(leftOfName("bolt")).backgroundColor).toBe(TRANSPARENT);
});
