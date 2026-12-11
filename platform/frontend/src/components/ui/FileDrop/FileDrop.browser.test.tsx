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

/* FileDrop in a real browser, with the app's CSS: the dashed zone and its text
 * as in Figma F′.4 and G′.6, the hover, drag-over, rejected and focus styles,
 * and that every line passes contrast in both themes. FileDrop.dom.test.tsx
 * covers clicks, drops and the keyboard. */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
// The real pointer and keyboard (Playwright), so CSS :hover and
// :focus-visible apply; @testing-library/user-event only fires events
import { userEvent } from "vitest/browser";
import { contrastRatio, layered, setTheme, THEMES, token, TRANSPARENT } from "@/test/browserColors";
import { FileDrop } from "./FileDrop.tsx";

const HINT = "Square, at least 64 × 64. Shown at 32 px in the sidebar.";
const upload = () => screen.getByRole("button", { name: "Upload" });
const zone = () => upload().closest<HTMLElement>("[data-state]")!;
const style = (element: Element) => getComputedStyle(element);
const px = (value: string) => Number.parseFloat(value);

/** Fires a real drag event on the zone, carrying `files`. fireEvent.drop(el,
 * { dataTransfer }) copies only own properties, which drops a real
 * DataTransfer's files in Chromium, so the event is built here instead. */
function drag(type: "dragenter" | "drop", ...files: File[]) {
  const dataTransfer = new DataTransfer();
  for (const file of files) dataTransfer.items.add(file);
  fireEvent(zone(), new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
}

function renderDrop() {
  render(
    <div style={{ width: 618 }}>
      <FileDrop accept={[".svg", ".png"]} label="or drop an SVG or PNG" hint={HINT} onFile={() => {}} />
    </div>,
  );
}

beforeEach(() => setTheme("dark"));

for (const theme of THEMES) {
  // Behavior: at rest the zone is a dashed 8px-round box with a faint border
  // and no fill; Upload is the primary text color and semibold, the line is
  // muted and the hint quieter, all 13px and 12px as in Figma. Each passes
  // 4.5:1 on the page and on the panel the settings sections sit on.
  test(`the resting zone matches Figma and its text passes contrast (${theme} theme)`, () => {
    setTheme(theme);
    renderDrop();
    const box = style(zone());

    expect(box.borderTopStyle).toBe("dashed");
    expect(box.borderTopWidth).toBe("1px");
    expect(box.borderTopColor).toBe(token("line-strong"));
    expect(box.backgroundColor).toBe(TRANSPARENT);
    expect(px(box.borderTopLeftRadius)).toBe(8);
    expect(px(box.paddingLeft)).toBe(14);
    expect(px(box.paddingTop)).toBe(10);

    expect(style(upload()).color).toBe(token("primary-text"));
    expect(Number(style(upload()).fontWeight)).toBe(600);
    expect(px(style(upload()).fontSize)).toBe(13);
    const line = screen.getByText("or drop an SVG or PNG");
    expect(style(line).color).toBe(token("content-muted"));
    expect(px(style(line).fontSize)).toBe(13);
    expect(px(style(screen.getByText(HINT)).fontSize)).toBe(12);

    for (const surface of ["base-100", "base-200"]) {
      for (const element of [upload(), line, screen.getByText(HINT)]) {
        expect(contrastRatio(style(element).color, token(surface)), surface).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  // Behavior: holding a file over the zone turns its border primary and tints
  // it, so it's clear the drop will land there. Upload's primary text and the
  // gray lines still pass 4.5:1 on the tint over the page and the panel.
  test(`drag-over paints a primary border and tint (${theme} theme)`, () => {
    setTheme(theme);
    renderDrop();

    drag("dragenter", new File([""], "logo.svg", { type: "image/svg+xml" }));
    expect(style(zone()).borderTopColor).toBe(token("primary-mark"));
    expect(style(zone()).backgroundColor).toBe(token("tint-primary"));
    for (const surface of ["base-100", "base-200"]) {
      const tinted = layered(token(surface), token("tint-primary"));
      for (const element of [upload(), screen.getByText("or drop an SVG or PNG"), screen.getByText(HINT)]) {
        expect(contrastRatio(style(element).color, tinted), surface).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  // Behavior: after a file it can't take, the border is the error mark color
  // and the message under it is error text that passes contrast.
  test(`a rejected file paints an error border and readable error text (${theme} theme)`, () => {
    setTheme(theme);
    renderDrop();

    drag("drop", new File([""], "photo.jpg", { type: "image/jpeg" }));
    const error = screen.getByText("photo.jpg can't be used. Choose SVG or PNG.");
    expect(style(zone()).borderTopColor).toBe(token("error-mark"));
    expect(style(error).color).toBe(token("error-text"));
    expect(px(style(error).fontSize)).toBe(12);
    for (const surface of ["base-100", "base-200"]) {
      expect(contrastRatio(style(error).color, token(surface)), surface).toBeGreaterThanOrEqual(4.5);
    }
  });
}

// Behavior: hovering the zone adds a faint fill, so it reads as clickable.
// The border stays line-strong.
test("hover fills the zone", async () => {
  renderDrop();

  await userEvent.hover(zone());
  expect(style(zone()).borderTopColor).toBe(token("line-strong"));
  expect(style(zone()).backgroundColor).toBe(token("fill-hover"));
});

// Behavior: tabbing to Upload draws a 2px primary focus ring around the whole
// zone, not just the word, so it's plain where the keyboard is.
test("keyboard focus rings the whole zone", async () => {
  renderDrop();

  expect(style(zone()).outlineStyle).toBe("none");
  await userEvent.tab();
  expect(upload()).toHaveFocus();
  expect(style(zone()).outlineStyle).toBe("solid");
  expect(style(zone()).outlineWidth).toBe("2px");
  expect(style(zone()).outlineColor).toBe(token("primary-mark"));
});

// Behavior: the empty error line takes no room, so the zone sits flush with
// the logo beside it until there's something to say.
test("the error line takes no room until there's an error", () => {
  renderDrop();

  expect(screen.getByRole("alert").getBoundingClientRect().height).toBe(0);
});
