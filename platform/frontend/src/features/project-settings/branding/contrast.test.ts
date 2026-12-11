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

/* The contrast math behind the Theme card preview's text colors. */
import { expect, test } from "vitest";
import { contrastRatio, luminance, readableTextOn } from "./contrast.ts";

// Behavior: luminance runs from 0 for black to 1 for white, with WCAG's
// linear segment for very dark channels.
test("luminance is 0 for black, 1 for white, and linear for very dark channels", () => {
  expect(luminance("#000000")).toBe(0);
  expect(luminance("#FFFFFF")).toBeCloseTo(1, 5);
  expect(luminance("#0A0A0A")).toBeCloseTo(10 / 255 / 12.92, 6);
});

// Behavior: the ratio matches WCAG's published values and doesn't depend on
// which color is the text.
test("contrast ratio matches WCAG and is the same either way round", () => {
  expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
  expect(contrastRatio("#777777", "#FFFFFF")).toBeCloseTo(4.48, 2);
  expect(contrastRatio("#FFFFFF", "#0E7490")).toBeCloseTo(contrastRatio("#0E7490", "#FFFFFF"), 10);
  expect(contrastRatio("#0E7490", "#0E7490")).toBe(1);
});

// Behavior: text on a color is black or white, whichever reads better, so
// the placeholder Primary gets white and Secondary black, both passing AA.
test("text on a color is black or white, whichever reads better", () => {
  expect(readableTextOn("#0E7490")).toBe("#FFFFFF");
  expect(readableTextOn("#F59E0B")).toBe("#000000");
  expect(readableTextOn("#0B1416")).toBe("#FFFFFF");
  expect(readableTextOn("#FFFFFF")).toBe("#000000");
  expect(contrastRatio(readableTextOn("#0E7490"), "#0E7490")).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(readableTextOn("#F59E0B"), "#F59E0B")).toBeGreaterThanOrEqual(4.5);
});
