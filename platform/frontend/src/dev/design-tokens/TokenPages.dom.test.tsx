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
import { act, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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

// jsdom has no canvas and prints a notice each time one is asked for; the
// color page's hex readout asks for one per swatch. No canvas means no hex,
// which is what the page expects, so say that without the noise
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
});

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

/** The real getComputedStyle, with some properties made to read as given. */
function stubComputedStyle(values: () => Partial<Record<"backgroundColor" | "fontSize", string>>) {
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
    const style = real(element);
    return new Proxy(style, {
      get: (target, key) => {
        const given = values()[key as "backgroundColor"];
        if (given !== undefined) return given;
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  });
}

/** jsdom has no canvas; this one reads every painted color back as `rgb`. */
function stubCanvas(rgb: [number, number, number]) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        fillStyle: "",
        fillRect: () => {},
        getImageData: () => ({ data: [...rgb, 255] }),
      }) as unknown as CanvasRenderingContext2D,
  );
}

test("color page shows each color's rendered hex, unless index.css already writes it", () => {
  stubComputedStyle(() => ({ backgroundColor: "rgb(79, 70, 229)" }));
  stubCanvas([0x4f, 0x46, 0xe5]);
  render(<ColorTokens tokens={TOKENS} />);

  const light = within(column("light"));
  // base-100 is written #fff, so its rendered #4f46e5 differs and is shown
  const base = light.getByText("base-100").parentElement!;
  expect(within(base).getByText("#4f46e5")).toBeInTheDocument();
  // primary is written #4f46e5 and renders the same, so it's shown once, not twice
  const primary = light.getByText("primary").parentElement!;
  expect(within(primary).getAllByText("#4f46e5")).toHaveLength(1);
});

test("measures again once the web fonts have loaded", async () => {
  let fontsLoaded!: () => void;
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: new Promise<void>((resolve) => (fontsLoaded = resolve)) },
  });
  let size = "12px";
  stubComputedStyle(() => ({ fontSize: size }));

  render(<TypeTokens />);
  const labelled = (text: string) => (_: string, el: Element | null) =>
    el?.tagName === "CODE" && el.textContent === text;
  expect(within(column("light")).getByText(labelled("body · 12px"))).toBeInTheDocument();

  size = "14px";
  await act(async () => fontsLoaded());
  expect(within(column("light")).getByText(labelled("body · 14px"))).toBeInTheDocument();

  delete (document as { fonts?: unknown }).fonts;
});
