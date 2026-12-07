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
import { expect, test } from "vitest";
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
  expect(light.getByText("#fff", { selector: "code" })).toBeInTheDocument();
  expect(light.getByText("text: --color-primary-content")).toBeInTheDocument();
  expect(light.queryByText("--color-primary-content")).not.toBeInTheDocument();

  const dark = within(column("dark"));
  expect(dark.getByText("#000")).toBeInTheDocument();
  expect(dark.getByText("--color-only-light")).toBeInTheDocument();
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

test("spacing page draws each shape token and says what DaisyUI uses it for", () => {
  render(<SpacingTokens tokens={TOKENS} />);

  const light = within(column("light"));
  expect(light.getByRole("list", { name: "Spacing steps" }).children).toHaveLength(12);
  const shapes = within(light.getByRole("list", { name: "Shape tokens" }));
  expect(shapes.getByText("corner radius")).toBeInTheDocument();
  expect(shapes.getByText("border width")).toBeInTheDocument();
  expect(shapes.getByText("× 10 = input and button height")).toBeInTheDocument();
  expect(shapes.getByText("× 6 = checkbox and radio size")).toBeInTheDocument();
  expect(shapes.getByText("used inside DaisyUI's components")).toBeInTheDocument();

  expect(within(column("dark")).getAllByText("not set in this theme")).toHaveLength(4);
});
