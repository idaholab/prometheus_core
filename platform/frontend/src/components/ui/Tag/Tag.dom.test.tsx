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

/* Tag: a label for what something is, with an optional icon. */
import { render, screen } from "@testing-library/react";
import { Shield } from "lucide-react";
import { expect, test } from "vitest";
import { Tag } from "./Tag.tsx";

// Behavior: a tag shows its label; plain, monospace or with an icon, it reads
// only the label, because the icon is hidden from screen readers.
test.each([
  ["plain", {}],
  ["monospace", { mono: true }],
])("a %s tag shows its label", (_, props) => {
  render(<Tag label="CSV" {...props} />);
  expect(screen.getByText("CSV")).toHaveTextContent(/^CSV$/);
});

test("an icon is hidden from screen readers, so the tag reads only its label", () => {
  render(<Tag label="Admin" icon={Shield} />);

  const tag = screen.getByText("Admin");
  expect(tag).toHaveTextContent(/^Admin$/);
  expect(tag.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
});
