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

/* The app's fonts in a real browser: Geist for text, Geist Mono for font-mono,
 * including inside an element that sets its own theme (PPLT-561). */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

/** The first family the browser would use, without quotes. */
const firstFamily = (el: Element) =>
  getComputedStyle(el).fontFamily.split(",")[0].replace(/["']/g, "").trim();

// Behavior: body text and headings are Geist, and font-mono is Geist Mono, and
// both fonts are loaded, not falling back to a system font.
test("text is Geist and font-mono is Geist Mono", async () => {
  render(
    <>
      <h2>Heading</h2>
      <p>Body text</p>
      <code className="font-mono">JOB-4829</code>
    </>,
  );
  await document.fonts.ready;

  expect(firstFamily(document.body)).toBe("Geist Variable");
  expect(firstFamily(screen.getByRole("heading", { name: "Heading" }))).toBe("Geist Variable");
  expect(firstFamily(screen.getByText("Body text"))).toBe("Geist Variable");
  expect(firstFamily(screen.getByText("JOB-4829"))).toBe("Geist Mono Variable");
  // fonts.check() is true for a font that was never registered, so look for
  // the faces themselves, loaded
  const loaded = new Set([...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family));
  expect(loaded).toContain("Geist Variable");
  expect(loaded).toContain("Geist Mono Variable");
});

// Behavior: an element that sets its own theme keeps the app font. DaisyUI
// drops a quoted family name in its theme blocks, which left these in the
// system font.
test("an element with its own data-theme keeps the app font", () => {
  render(
    <div data-theme="light">
      <span>Inside a theme</span>
    </div>,
  );

  expect(firstFamily(screen.getByText("Inside a theme"))).toBe("Geist Variable");
});
