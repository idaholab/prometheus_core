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

/** The theme color each tone is drawn in, and how strong its background tint is. */
const TONE_COLORS: Record<StatusPillTone, { color: string; tint: number; dot: [string, number?] }> = {
  success: { color: "success", tint: 10, dot: ["success-mark"] },
  info: { color: "info", tint: 10, dot: ["info-mark"] },
  progress: { color: "primary", tint: 15, dot: ["primary-mark"] },
  warning: { color: "warning", tint: 10, dot: ["warning-mark"] },
  error: { color: "error", tint: 10, dot: ["error-mark"] },
  neutral: { color: "base-content", tint: 10, dot: ["base-content", 60] },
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
      const { color, tint, dot } = TONE_COLORS[tone];
      const pill = screen.getByText(`Status ${tone}`);
      const dotStyle = getComputedStyle(pill.querySelector('[aria-hidden="true"]')!);
      expect(getComputedStyle(pill).backgroundColor, tone).toBe(token(color, tint));
      expect(dotStyle.backgroundColor, tone).toBe(token(...dot));
      expect(getComputedStyle(pill).color, tone).toBe(token("base-content"));
    }
  });
}
