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

/* The token pages list what index.css defines. jsdom has no real layout, so
 * the measured sizes here aren't the app's; Storybook shows the real ones. */
import { render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { parseThemeTokens } from "./themeTokens";
import { ColorTokens, SpacingTokens, TypeTokens } from "./TokenPages";

const TOKENS = parseThemeTokens(`
  @plugin "daisyui/theme" {
    name: "light";
    --color-base-100: #fff;
    --color-primary: #4f46e5;
    --color-primary-content: #fff;
    --color-only-light: red;
    --radius-box: 1rem;
    --border: 1px;
    --size-field: 0.25rem;
    --size-selector: 0.25rem;
    --depth: 1;
  }
  @plugin "daisyui/theme" {
    name: "dark";
    --color-base-100: #000;
    --color-primary: #4f46e5;
    --color-primary-content: #fff;
    --radius-box: 1rem;
  }
`);

const column = (theme: string) => screen.getByRole("region", { name: `${theme} theme` });

test("color page shows each color in both themes and folds -content into its base", () => {
  render(<ColorTokens tokens={TOKENS} />);

  const light = within(column("light"));
  expect(light.getByRole("list", { name: "Surfaces and text" })).toBeInTheDocument();
  expect(light.getByText("#fff", { selector: "code" })).toBeInTheDocument();
  expect(light.getByText("text on it: primary-content")).toBeInTheDocument();
  expect(light.getByText(/^The main action and the selected state/)).toBeInTheDocument();
  expect(light.queryByText("primary-content", { selector: "code" })).not.toBeInTheDocument();

  const dark = within(column("dark"));
  expect(dark.getByText("#000")).toBeInTheDocument();
  expect(dark.getByText("only-light")).toBeInTheDocument();
  expect(dark.getByText("not set in this theme")).toBeInTheDocument();
});

test("type page shows every heading level and text size in both themes", () => {
  render(<TypeTokens />);

  for (const theme of ["light", "dark"]) {
    const col = within(column(theme));
    expect(col.getAllByRole("presentation")).toHaveLength(6);
    for (const label of ["h1", "h6", "body", "text-xs", "text-2xl"]) {
      // "<label> · <measured size>", as two text nodes in one <code>
      const named = (_: string, el: Element | null) =>
        el?.tagName === "CODE" && (el.textContent ?? "").split(" · ")[0] === label;
      expect(col.getByText(named)).toBeInTheDocument();
    }
  }
});

test("spacing page explains each shape token, and flags a token with no note", () => {
  render(<SpacingTokens tokens={TOKENS} />);

  const light = within(column("light"));
  expect(light.getByRole("list", { name: "Spacing steps" }).children).toHaveLength(12);
  expect(light.getAllByText("most used")).toHaveLength(4);
  expect(light.getByRole("button", { name: "Button" })).toBeInTheDocument();
  // The sample controls are one named group, so a screen reader announces what they are
  expect(light.getByRole("group", { name: "Shape tokens in use" })).toBeInTheDocument();

  const shapes = within(light.getByRole("list", { name: "Shape tokens" }));
  expect(shapes.getByText(/^Corner radius of containers/)).toBeInTheDocument();
  expect(shapes.getByText(/^Border width of DaisyUI components/)).toBeInTheDocument();
  expect(shapes.getByText(/^Base unit for fields/)).toBeInTheDocument();
  expect(shapes.getByText(/^Base unit for small controls/)).toBeInTheDocument();
  expect(shapes.getByText(/^Whether DaisyUI adds its shading/)).toBeInTheDocument();

  expect(within(column("dark")).getAllByText("not set in this theme")).toHaveLength(4);
});

test("a token with no note says where to add one", () => {
  const tokens = parseThemeTokens(`@plugin "daisyui/theme" { name: "light"; --color-made-up: red; }`);
  render(<ColorTokens tokens={tokens} />);
  expect(within(column("light")).getByText(/^No note yet/)).toBeInTheDocument();
});

test("type page names the fonts it measured, falling back when it can't", () => {
  render(<TypeTokens />);
  // jsdom computes no font family, so the intro uses its fallback words
  expect(screen.getByText("the heading font")).toBeInTheDocument();
  expect(screen.getByText("the body font")).toBeInTheDocument();
  expect(within(column("light")).getByText("JOB-4829 · v1.4 · S3_BUCKET")).toBeInTheDocument();
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("type page shows each size it measured next to its label", () => {
  // jsdom computes no sizes, so make every element read as 14px
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
    const style = real(element);
    return new Proxy(style, {
      get: (target, key) => (key === "fontSize" ? "14px" : Reflect.get(target, key)),
    });
  });
  render(<TypeTokens />);
  const labelled = (text: string) => (_: string, el: Element | null) =>
    el?.tagName === "CODE" && el.textContent === text;
  expect(within(column("light")).getByText(labelled("body · 14px"))).toBeInTheDocument();
  expect(within(column("light")).getByText(labelled("h1 · 14px"))).toBeInTheDocument();
});
