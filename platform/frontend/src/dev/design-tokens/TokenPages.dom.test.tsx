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
    --color-primary-text: #4f46e5;
    --color-primary-mark: var(--color-primary-text);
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
    --color-primary-text: #818cf8;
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

/** A color token's row: its name, its note, and its light and dark values. */
const colorRow = (name: string) => screen.getByRole("group", { name });
const themeValue = (row: HTMLElement, theme: string) =>
  within(row).getByRole("group", { name: new RegExp(`^${theme}: `) });

test("color page shows each color once, with its light and dark values side by side", () => {
  render(<ColorTokens tokens={TOKENS} />);

  expect(screen.getByRole("list", { name: "Surfaces and text" })).toBeInTheDocument();
  const base = colorRow("base-100");
  expect(within(themeValue(base, "light")).getByText("#fff")).toBeInTheDocument();
  expect(within(themeValue(base, "dark")).getByText("#000")).toBeInTheDocument();

  // primary-content is folded into primary's row, not a row of its own
  const primary = colorRow("primary");
  expect(within(primary).getByText("+ primary-content")).toBeInTheDocument();
  expect(within(primary).getByText(/^The main action and the selected state/)).toBeInTheDocument();
  expect(screen.queryByText("primary-content")).not.toBeInTheDocument();
  // Each theme's swatch is scoped to that theme, so its var() resolves there
  for (const theme of ["light", "dark"]) {
    for (const aa of within(themeValue(primary, theme)).getAllByText("Aa")) {
      expect(aa.closest("[data-theme]")).toHaveAttribute("data-theme", theme);
    }
  }

  expect(
    within(themeValue(colorRow("only-light"), "dark")).getByText("not set in this theme"),
  ).toBeInTheDocument();
});

// Behavior: a color's -text color sits on its row, beside the -content pair:
// an "Aa" in the -text color on each theme's page, not a row of its own.
test("color page shows each color's -text on its row, in each theme", () => {
  render(<ColorTokens tokens={TOKENS} />);

  const primary = colorRow("primary");
  expect(within(primary).getByText("+ primary-text")).toBeInTheDocument();
  expect(screen.queryByText("primary-text", { selector: "span.font-mono" })).not.toBeInTheDocument();
  for (const theme of ["light", "dark"]) {
    const samples = within(themeValue(primary, theme)).getAllByText("Aa");
    // The -content pair on the fill, then the -text sample on the page
    expect(samples.map((aa) => (aa as HTMLElement).style.color)).toEqual([
      "var(--color-primary-content)",
      "var(--color-primary-text)",
    ]);
  }
  // A color with no -text gets no sample
  expect(within(colorRow("base-100")).queryByText("Aa")).not.toBeInTheDocument();
});

test("type page shows the fonts, every heading level and every text size", () => {
  render(<TypeTokens />);

  expect(screen.getAllByRole("presentation")).toHaveLength(6);
  const lists = { Headings: ["h1", "h6"], "Text sizes": ["body", "text-xs", "text-2xl"] };
  for (const [list, labels] of Object.entries(lists)) {
    for (const label of labels) {
      // "<label> · <measured size>", as two text nodes in one <code>
      const named = (_: string, el: Element | null) =>
        el?.tagName === "CODE" && (el.textContent ?? "").split(" · ")[0] === label;
      expect(within(screen.getByRole("list", { name: list })).getByText(named)).toBeInTheDocument();
    }
  }
  expect(screen.getByText("Mono (font-mono)")).toBeInTheDocument();
});

test("spacing page explains each shape token with both themes' values, and flags a missing one", () => {
  render(<SpacingTokens tokens={TOKENS} />);

  expect(screen.getByRole("list", { name: "Spacing steps" }).children).toHaveLength(12);
  expect(screen.getAllByText("Most used")).toHaveLength(4);
  expect(screen.getByRole("button", { name: "Button" })).toBeInTheDocument();
  // The sample controls are one named group, so a screen reader announces what they are
  expect(screen.getByRole("group", { name: "Shape tokens in use" })).toBeInTheDocument();

  const shapes = within(screen.getByRole("list", { name: "Shape tokens" }));
  expect(shapes.getByText(/^Corner radius of containers/)).toBeInTheDocument();
  expect(shapes.getByText(/^Border width of DaisyUI components/)).toBeInTheDocument();
  expect(shapes.getByText(/^Base unit for fields/)).toBeInTheDocument();
  expect(shapes.getByText(/^Base unit for small controls/)).toBeInTheDocument();
  expect(shapes.getByText(/^Whether DaisyUI adds its shading/)).toBeInTheDocument();

  // radius-box is set in both themes; the dark theme sets none of the other four
  expect(shapes.getAllByText("1rem")).toHaveLength(2);
  expect(shapes.getAllByText("not set in this theme")).toHaveLength(4);
});

test("a token with no note says where to add one", () => {
  const tokens = parseThemeTokens(`@plugin "daisyui/theme" { name: "light"; --color-made-up: red; }`);
  render(<ColorTokens tokens={tokens} />);
  expect(within(colorRow("made-up")).getByText(/^No note yet/)).toBeInTheDocument();
});

test("type page names the fonts it measured, falling back when it can't", () => {
  render(<TypeTokens />);
  // jsdom computes no font family, so the page uses its fallback words
  expect(screen.getAllByText("the heading font").length).toBeGreaterThan(0);
  expect(screen.getAllByText("the body font").length).toBeGreaterThan(0);
  expect(screen.getByText("JOB-4829 · v1.4 · S3_BUCKET")).toBeInTheDocument();
});

/** The real getComputedStyle, with some properties made to read as given. */
function stubComputedStyle(values: () => Partial<Record<"backgroundColor" | "color" | "fontSize", string>>) {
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

/** jsdom has no canvas; this one reads a painted `rgb(r, g, b)` back as itself. */
function stubPaintingCanvas() {
  let painted = [0, 0, 0];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        set fillStyle(color: string) {
          painted = color.match(/\d+/g)!.map(Number);
        },
        fillRect: () => {},
        getImageData: () => ({ data: [...painted, 255] }),
      }) as unknown as CanvasRenderingContext2D,
  );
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

  // base-100 is written #fff, so its rendered #4f46e5 differs and is shown
  expect(within(themeValue(colorRow("base-100"), "light")).getByText("#4f46e5")).toBeInTheDocument();
  // primary is written #4f46e5 and renders the same, so it's shown once, not twice
  expect(within(themeValue(colorRow("primary"), "light")).getAllByText("#4f46e5")).toHaveLength(1);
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
  expect(screen.getByText(labelled("body · 12px"))).toBeInTheDocument();

  size = "14px";
  await act(async () => fontsLoaded());
  expect(screen.getByText(labelled("body · 14px"))).toBeInTheDocument();

  delete (document as { fonts?: unknown }).fonts;
});

test("color page shows a color's -text hex, and its -mark hex only where it differs", () => {
  let mark = "rgb(129, 140, 248)";
  stubComputedStyle(() => ({ backgroundColor: mark, color: "rgb(79, 70, 229)" }));
  stubPaintingCanvas();
  const { unmount } = render(<ColorTokens tokens={TOKENS} />);
  const light = themeValue(colorRow("primary"), "light");
  expect(within(light).getByText("text #4f46e5")).toBeInTheDocument();
  expect(within(light).getByText("mark #818cf8")).toBeInTheDocument();
  unmount();

  // The mark is an alias of -text, so the same hex isn't shown twice
  mark = "rgb(79, 70, 229)";
  render(<ColorTokens tokens={TOKENS} />);
  expect(within(themeValue(colorRow("primary"), "light")).queryByText(/^mark /)).not.toBeInTheDocument();
});
