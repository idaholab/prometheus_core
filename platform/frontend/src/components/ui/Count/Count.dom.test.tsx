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

/* Count reads as a phrase: the number, then the noun in the right form. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { Count } from "./Count.tsx";

// Behavior: given a count and a noun, the label uses the singular for exactly
// one and the plural (noun + "s" unless given) for anything else, zero included.
test.each([
  [0, "member", undefined, "0 members"],
  [1, "member", undefined, "1 member"],
  [2, "member", undefined, "2 members"],
  [1, "person", "people", "1 person"],
  [3, "person", "people", "3 people"],
])("count %i of %s (plural %s) reads %s", (count, noun, plural, text) => {
  render(<Count count={count} noun={noun} plural={plural} />);
  expect(screen.getByText(text)).toBeInTheDocument();
});
