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

/* StatusPill: the label carries the status, so color is never the only signal. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { StatusPill, type StatusPillTone } from "./StatusPill.tsx";

const TONES: StatusPillTone[] = ["success", "info", "progress", "warning", "error", "neutral"];

// Behavior: in every tone, the pill reads exactly its label. The colored dot
// is hidden from screen readers, so nothing else is announced. (The tone only
// changes color, which StatusPill.browser.test.tsx checks.)
test("in every tone, it reads only its label, with the dot hidden", () => {
  render(
    <>
      {TONES.map((tone) => (
        <StatusPill key={tone} label={`Status ${tone}`} tone={tone} />
      ))}
    </>,
  );

  for (const tone of TONES) {
    const pill = screen.getByText(`Status ${tone}`);
    expect(pill).toHaveTextContent(new RegExp(`^Status ${tone}$`));
    expect(pill.querySelector('[aria-hidden="true"]')).not.toBeNull();
  }
});
