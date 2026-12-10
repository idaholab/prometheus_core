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

/* ListCard in a real browser, with the app's CSS: what each state paints in
 * both themes, the hover and focus styles, and the card's shape (Figma
 * ListCard 2383:676). ListCard.dom.test.tsx covers names, selection and keys. */
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
// The real pointer and keyboard (Playwright), so CSS :hover and
// :focus-visible apply; @testing-library/user-event only fires events
import { userEvent } from "vitest/browser";
import { setTheme, THEMES, token } from "@/test/browserColors";
import { ListCard, type ListCardTone } from "./ListCard.tsx";

const card = (name: string) => screen.getByRole("button", { name: new RegExp(name) });
const style = (name: string) => getComputedStyle(card(name));
const px = (value: string) => Number.parseFloat(value);

beforeEach(() => setTheme("dark"));

/** Each state's border color and fill, as tokens with an optional tint. */
const STATES: {
  name: string;
  tone: ListCardTone;
  selected?: boolean;
  border: [string, number?];
  fill: [string, number?];
}[] = [
  { name: "Neutral", tone: "neutral", border: ["base-content", 10], fill: ["base-200"] },
  { name: "Selected", tone: "neutral", selected: true, border: ["primary-mark"], fill: ["primary", 10] },
  { name: "Warning", tone: "warning", border: ["warning-mark"], fill: ["warning", 8] },
  { name: "Error", tone: "error", border: ["error-mark"], fill: ["error", 8] },
  // Selected wins over a tone.
  { name: "Selected error", tone: "error", selected: true, border: ["primary-mark"], fill: ["primary", 10] },
];

for (const theme of THEMES) {
  // Behavior: each state has its own border and fill in the theme's colors, so
  // a card that needs attention or failed stands out from the rest, and the
  // selected card always reads as selected. The title stays the ordinary text
  // color in every state, so it reads (and passes contrast) whatever the tone.
  test(`each state paints its own border and fill (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        {STATES.map((s) => (
          <ListCard key={s.name} title={s.name} tone={s.tone} selected={s.selected} onSelect={() => {}} />
        ))}
      </>,
    );

    for (const s of STATES) {
      expect(style(`^${s.name}$`).borderTopColor, s.name).toBe(token(...s.border));
      expect(style(`^${s.name}$`).backgroundColor, s.name).toBe(token(...s.fill));
      expect(getComputedStyle(screen.getByText(s.name)).color, s.name).toBe(token("base-content"));
    }
  });
}

// Behavior: selecting a card only changes its colors; every state has the
// same 1px border, so the list never shifts when the selection moves.
test("every state has the same border width", () => {
  render(
    <>
      {STATES.map((s) => (
        <ListCard key={s.name} title={s.name} tone={s.tone} selected={s.selected} onSelect={() => {}} />
      ))}
    </>,
  );

  for (const s of STATES) expect(style(`^${s.name}$`).borderTopWidth, s.name).toBe("1px");
});

// Behavior: the card has Figma's shape: 8px corners, 14px by 16px padding,
// 8px between its rows, and a 14px semibold title.
test("has Figma's radius, padding, gap and title type", () => {
  render(<ListCard title="Thermal solve" itemId="JOB-4029" onSelect={() => {}} />);
  const s = style("Thermal solve");
  const title = getComputedStyle(screen.getByText("Thermal solve"));

  expect(px(s.borderTopLeftRadius)).toBe(8);
  expect([px(s.paddingTop), px(s.paddingRight), px(s.paddingBottom), px(s.paddingLeft)]).toEqual([
    14, 16, 14, 16,
  ]);
  expect(px(s.rowGap)).toBe(8);
  expect(px(title.fontSize)).toBe(14);
  expect(Number(title.fontWeight)).toBe(600);
});

// Behavior: hovering a neutral card brightens its border, so it reads as
// clickable; a toned card deepens its tint instead.
test("hover brightens a neutral card's border and deepens a toned card's tint", async () => {
  render(
    <>
      <ListCard title="Plain" onSelect={() => {}} />
      <ListCard title="Needs input" tone="warning" onSelect={() => {}} />
    </>,
  );

  await userEvent.hover(card("Plain"));
  expect(style("Plain").borderTopColor).toBe(token("base-content", 25));

  await userEvent.hover(card("Needs input"));
  expect(style("Needs input").backgroundColor).toBe(token("warning", 12));
});

// Behavior: a card reached with the keyboard shows a 2px primary-mark focus ring
// outside its border, so it's visible on the selected card's primary border too.
test("keyboard focus shows a primary ring outside the card", async () => {
  render(<ListCard title="Thermal solve" selected onSelect={() => {}} />);

  await userEvent.keyboard("{Tab}");
  const s = style("Thermal solve");

  expect(s.outlineStyle).toBe("solid");
  expect(px(s.outlineWidth)).toBe(2);
  expect(px(s.outlineOffset)).toBe(2);
  expect(s.outlineColor).toBe(token("primary-mark"));
});

// Behavior: a long title or ID never widens the card: the title wraps and
// the ID is cut off with an ellipsis, with the status pill still in view.
test("long text wraps or truncates inside the card", () => {
  const long = "Comprehensive_material_analysis_for_every_alloy_and_every_temperature_in_the_set";
  render(
    <div style={{ width: 320 }}>
      <ListCard
        title={long}
        itemId={long}
        status={{ label: "Running", tone: "progress" }}
        onSelect={() => {}}
      />
    </div>,
  );
  const box = card("Running").getBoundingClientRect();
  const pill = screen.getByText("Running").getBoundingClientRect();

  expect(box.width).toBeLessThanOrEqual(320);
  expect(card("Running").scrollWidth).toBeLessThanOrEqual(card("Running").clientWidth);
  expect(pill.right).toBeLessThanOrEqual(box.right);
  expect(screen.getAllByText(long)[0].getBoundingClientRect().height).toBeLessThan(20);
});

// Behavior: the ID sits just above the title, the status pill to the right of
// both with its top level with the ID, as in Figma's top row.
test("the ID sits over the title, with the status to the right", () => {
  render(
    <ListCard
      title="Thermal solve"
      itemId="JOB-4029"
      status={{ label: "Running", tone: "progress" }}
      onSelect={() => {}}
    />,
  );
  const id = screen.getByText("JOB-4029").getBoundingClientRect();
  const title = screen.getByText("Thermal solve").getBoundingClientRect();
  const pill = screen.getByText("Running").getBoundingClientRect();

  expect(title.top - id.bottom).toBeCloseTo(2, 0);
  expect(pill.left).toBeGreaterThan(title.right);
  expect(Math.abs(pill.top - id.top)).toBeLessThanOrEqual(1);
});
