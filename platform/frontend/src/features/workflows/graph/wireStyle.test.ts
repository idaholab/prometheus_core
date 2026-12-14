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

/* A workflow wire MUST draw an order edge dotted, distinct from a data edge, with
 * invalid > dashed > order > solid. */
import { describe, expect, test } from "vitest";

import { wireStyle } from "./wireStyle.ts";

describe("wire_style", () => {
  test("an unset or data wire is solid", () => {
    expect(wireStyle(undefined)).toEqual({});
    expect(wireStyle({ kind: "data" })).toEqual({});
  });

  test("an order wire is dotted", () => {
    expect(wireStyle({ kind: "order" }).strokeDasharray).toBe("2 4");
  });

  test("a dashed order wire is dashed, without the muted order stroke", () => {
    const style = wireStyle({ kind: "order", dashed: true });

    expect(style.strokeDasharray).toBe("5 4");
    expect(style.stroke).toBeUndefined();
  });

  test("an invalid wire is dashed in red over dashed and order", () => {
    const style = wireStyle({ kind: "order", dashed: true, invalid: true });

    expect(style.strokeDasharray).toBe("5 4");
    expect(style.stroke).toBe("var(--color-error)");
  });
});
