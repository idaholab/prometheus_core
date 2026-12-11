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

/* The line, fill and tint tokens in a real browser, with the app's CSS: each
 * is the level index.css says, and text laid on a tint still reads (WCAG 2.1
 * AA, 4.5:1) on every surface it sits on, in both themes. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { ListCard } from "@/components/ui/ListCard";
import { StatusPill } from "@/components/ui/StatusPill";
import { contrastRatio, cssColor, layered, setTheme, THEMES, token } from "./browserColors";

const TONES = ["primary", "info", "success", "warning", "error"];
const GRAY_TEXT = ["base-content", "content-muted", "content-subtle"];

const SURFACES = {
  "base-100": () => token("base-100"),
  "base-200": () => token("base-200"),
  "base-300": () => token("base-300"),
  // The menu-panel surface (menus, popovers), mixed as index.css does
  menu: () => cssColor("color-mix(in oklab, var(--color-base-content) 5%, var(--color-base-100))"),
};

/** Each token and the color and level it's made of. */
const LEVELS: Record<string, [string, number]> = {
  line: ["base-content", 10],
  "line-strong": ["base-content", 20],
  "fill-hover": ["base-content", 5],
  "fill-selected": ["base-content", 10],
  overlay: ["base-100", 90],
  ...Object.fromEntries(
    TONES.flatMap((tone) => [
      [`tint-${tone}`, [tone, 10]],
      // Success has no -strong: nothing in success is selected or hovered
      ...(tone === "success" ? [] : [[`tint-${tone}-strong`, [tone, 15]]]),
      [`line-${tone}`, [tone, 50]],
    ]),
  ),
};

for (const theme of THEMES) {
  // Behavior: every token is its color at the level index.css gives it.
  test(`each line, fill and tint is its color at its level (${theme} theme)`, () => {
    setTheme(theme);
    for (const [name, [color, percent]] of Object.entries(LEVELS)) {
      expect(token(name), name).toBe(token(color, percent));
    }
  });

  // Behavior: gray text passes 4.5:1 on every tint and neutral fill, laid
  // over every surface.
  test(`gray text passes contrast on every tint over every surface (${theme} theme)`, () => {
    setTheme(theme);
    const fills = [
      "fill-hover",
      "fill-selected",
      ...TONES.flatMap((t) => (t === "success" ? [`tint-${t}`] : [`tint-${t}`, `tint-${t}-strong`])),
    ];
    for (const fill of fills) {
      for (const [surface, color] of Object.entries(SURFACES)) {
        const back = layered(color(), token(fill));
        for (const text of GRAY_TEXT) {
          expect(
            contrastRatio(token(text), back),
            `${text} on ${fill} over ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  // Behavior: a tone's -ink passes on its own tint over base-100 and
  // base-200, where a notice or a selected card sits.
  test(`a tone's -ink passes on its tint over base-100 and base-200 (${theme} theme)`, () => {
    setTheme(theme);
    for (const tone of TONES) {
      for (const surface of ["base-100", "base-200"]) {
        const back = layered(token(surface), token(`tint-${tone}`));
        expect(
          contrastRatio(token(`${tone}-ink`), back),
          `${tone}-ink over ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
}

// Behavior: over the light theme's base-300 a tone's -ink fails on its
// tint, which is why a notice there lays its tint over a solid base-100.
test("over light base-300 a tone's -ink fails on its tint, and passes over a base-100 underlay", () => {
  setTheme("light");
  const onBase300 = layered(token("base-300"), token("tint-primary"));
  expect(contrastRatio(token("primary-ink"), onBase300)).toBeLessThan(4.5);
  for (const tone of TONES) {
    const underlaid = layered(token("base-300"), token("base-100"), token(`tint-${tone}`));
    expect(contrastRatio(token(`${tone}-ink`), underlaid), tone).toBeGreaterThanOrEqual(4.5);
  }
});

/** The shadows, as index.css writes them; they're the same in both themes. */
const SHADOWS: Record<string, string> = {
  raised: "rgba(0, 0, 0, 0.1) 0px 1px 3px 0px, rgba(0, 0, 0, 0.1) 0px 1px 2px -1px",
  overlay: "rgba(0, 0, 0, 0.4) 0px 10px 15px -3px, rgba(0, 0, 0, 0.4) 0px 4px 6px -4px",
  dock: "rgba(0, 0, 0, 0.3) 0px -6px 10px 0px",
};

/** A div with these classes in the page, and its computed style. */
function probe(className: string) {
  const element = document.createElement("div");
  element.className = className;
  document.body.append(element);
  const style = getComputedStyle(element);
  return { style, remove: () => element.remove() };
}

for (const theme of THEMES) {
  // Behavior: each shadow class draws its token's shadow in both themes.
  test(`the three shadow classes draw their tokens (${theme} theme)`, () => {
    setTheme(theme);
    for (const [name, value] of Object.entries(SHADOWS)) {
      const { style, remove } = probe(`shadow-${name}`);
      // Tailwind's shadow-* puts its empty ring layers first, then the token's
      expect(style.boxShadow.endsWith(value), name).toBe(true);
      remove();
    }
  });

  // Behavior: shared components draw their borders and fills from the
  // tokens, so a wrong mapping in a migration (a 20% border moved to the 10%
  // line, say) fails here and not only in a screenshot.
  test(`ListCard and StatusPill draw from the tokens (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        <ListCard title="Neutral" onSelect={() => {}} />
        <ListCard title="Selected" selected onSelect={() => {}} />
        <ListCard title="Warning" tone="warning" onSelect={() => {}} />
        <StatusPill label="Done" tone="success" />
        <StatusPill label="Idle" tone="neutral" />
      </>,
    );
    const card = (name: string) => getComputedStyle(screen.getByRole("button", { name: new RegExp(name) }));
    expect(card("Neutral").borderTopColor).toBe(token("line"));
    expect(card("Selected").backgroundColor).toBe(token("tint-primary"));
    expect(card("Warning").backgroundColor).toBe(token("tint-warning"));
    expect(getComputedStyle(screen.getByText("Done").closest("span[class*='bg-']")!).backgroundColor).toBe(
      token("tint-success"),
    );
    expect(getComputedStyle(screen.getByText("Idle").closest("span[class*='bg-']")!).backgroundColor).toBe(
      token("fill-selected"),
    );
  });
}

// Behavior: the shadows are the app's three, and menu-panel uses the line
// border and the overlay shadow.
test("menu-panel uses the line border and the overlay shadow", () => {
  setTheme("dark");
  const probe = document.createElement("div");
  probe.className = "menu-panel";
  const shadow = document.createElement("div");
  shadow.className = "shadow-overlay";
  document.body.append(probe, shadow);
  const style = getComputedStyle(probe);
  expect(style.borderTopColor).toBe(token("line"));
  // Tailwind's shadow-* puts its empty ring layers first, then the token's
  expect(style.boxShadow).not.toBe("none");
  expect(getComputedStyle(shadow).boxShadow.endsWith(style.boxShadow)).toBe(true);
  probe.remove();
  shadow.remove();
});
