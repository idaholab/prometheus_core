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

/* StatusPill in a real browser: each tone paints its own color, in both themes. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { StatusPill, type StatusPillTone } from "./StatusPill.tsx";

/** The tint each tone's pill is filled with, and its dot's color. */
const TONE_COLORS: Record<StatusPillTone, { pill: string; dot: string }> = {
  success: { pill: "tint-success", dot: "success-mark" },
  info: { pill: "tint-info", dot: "info-mark" },
  progress: { pill: "tint-primary-strong", dot: "primary-mark" },
  warning: { pill: "tint-warning", dot: "warning-mark" },
  error: { pill: "tint-error", dot: "error-mark" },
  neutral: { pill: "fill-selected", dot: "content-subtle" },
};

for (const theme of THEMES) {
  // Behavior: in each theme, a pill's background is a faint tint of its tone
  // and its dot the tone's mark color, which passes 3:1 where the tone itself
  // doesn't; the label stays in the ordinary text color, so it reads (and
  // passes contrast) whatever the tone.
  test(`each tone paints its own color (${theme} theme)`, () => {
    setTheme(theme);
    const tones = Object.keys(TONE_COLORS) as StatusPillTone[];
    render(
      <>
        {tones.map((tone) => (
          <StatusPill key={tone} label={`Status ${tone}`} tone={tone} />
        ))}
      </>,
    );

    for (const tone of tones) {
      const { pill: fill, dot } = TONE_COLORS[tone];
      const pill = screen.getByText(`Status ${tone}`);
      const dotStyle = getComputedStyle(pill.querySelector('[aria-hidden="true"]')!);
      expect(getComputedStyle(pill).backgroundColor, tone).toBe(token(fill));
      expect(dotStyle.backgroundColor, tone).toBe(token(dot));
      expect(getComputedStyle(pill).color, tone).toBe(token("base-content"));
    }
  });
}
