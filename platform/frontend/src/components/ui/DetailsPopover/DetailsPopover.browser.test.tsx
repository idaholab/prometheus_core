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

/* DetailsPopover in a real browser, with the app's CSS: where it opens, its
 * menu surface and error block in both themes, and the label and value
 * baselines (Figma DetailsPopover 2399:1843). DetailsPopover.dom.test.tsx
 * covers opening and closing. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { DetailsPopover } from "./DetailsPopover.tsx";

const px = (value: string) => Number.parseFloat(value);

/** The popover at the end of a 592px strip, as the Jobs Console places it. */
async function openAtStripEnd(kind: "info" | "error") {
  render(
    <div style={{ width: 592, display: "flex", justifyContent: "flex-end", marginLeft: 200 }}>
      <DetailsPopover
        label="Open"
        content={
          kind === "info"
            ? {
                kind,
                title: "Why it's paused",
                body: "Waiting on a review.",
                rows: [{ label: "Waiting", value: "4m" }],
              }
            : { kind, title: "Why it failed", source: "Error · FEA Solver", message: "Solver diverged." }
        }
      />
    </div>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Open" }));
  return screen.getByRole("dialog");
}

// Behavior: it opens 6px under the link, right-aligned to it, 380px wide, so
// it stays over the panel instead of running off its right edge.
test("opens 6px under the link, right-aligned, 380px wide", async () => {
  const dialog = await openAtStripEnd("info");
  const link = screen.getByRole("button", { name: "Open" }).getBoundingClientRect();
  const box = dialog.getBoundingClientRect();

  expect(box.top - link.bottom).toBeCloseTo(6, 0);
  expect(box.right).toBeCloseTo(link.right, 0);
  expect(box.width).toBe(380);
});

for (const theme of THEMES) {
  // Behavior: it has the menu surface (a 12% border and a shadow, 12px
  // corners), and the error's message sits in the darkest block, so it reads
  // as raw output.
  test(`has the menu surface, and the error block is darkest (${theme} theme)`, async () => {
    setTheme(theme);
    const dialog = await openAtStripEnd("error");
    const style = getComputedStyle(dialog);
    const block = getComputedStyle(screen.getByText("Solver diverged."));

    expect(style.borderTopColor).toBe(token("base-content", 12));
    expect(style.boxShadow).not.toBe("none");
    expect(px(style.borderTopLeftRadius)).toBe(12);
    expect(block.backgroundColor).toBe(token("base-300"));
    expect(block.fontFamily).toMatch(/mono/i);
  });
}

for (const theme of THEMES) {
  // Behavior: the row labels are the lightest text in the popover, at 60% of
  // the text color, the lowest that reads (4.5:1) on the menu surface in both
  // themes; at 50% they were 4.3:1 in dark and 3.8:1 in light.
  test(`row labels are light enough to read on the menu (${theme} theme)`, async () => {
    setTheme(theme);
    await openAtStripEnd("info");
    expect(getComputedStyle(screen.getByText("Waiting")).color).toBe(token("base-content", 60));
  });
}

/** Where an element's text baseline sits: an empty inline-block's bottom edge
 * rests on the baseline, whatever the font's ascent and descent. */
function baseline(element: HTMLElement): number {
  const probe = document.createElement("span");
  probe.style.display = "inline-block";
  element.append(probe);
  const y = probe.getBoundingClientRect().bottom;
  probe.remove();
  return y;
}

// Behavior: a label and its value sit on one baseline at the same size. The
// label is monospace and the value isn't, so their boxes end at different
// heights; the baselines are what must line up.
test("a label and its value share size and baseline", async () => {
  await openAtStripEnd("info");
  const label = screen.getByText("Waiting");
  const value = screen.getByText("4m");

  expect(getComputedStyle(label).fontSize).toBe(getComputedStyle(value).fontSize);
  expect(Math.abs(baseline(label) - baseline(value))).toBeLessThanOrEqual(0.5);
});

// Behavior: on a screen narrower than 380px plus margins, it narrows to fit.
test("narrows on a small screen", async () => {
  const { page } = await import("vitest/browser");
  await page.viewport(360, 700);
  render(
    <div style={{ display: "flex", justifyContent: "flex-end" }}>
      <DetailsPopover
        label="Open"
        content={{ kind: "error", title: "Failed", source: "Error", message: "x" }}
      />
    </div>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Open" }));

  expect(screen.getByRole("dialog").getBoundingClientRect().width).toBeLessThanOrEqual(360 - 32);
  await page.viewport(414, 896);
});
