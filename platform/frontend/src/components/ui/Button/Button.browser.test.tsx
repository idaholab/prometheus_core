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

/* Button in a real browser, with the app's CSS: what each variant, size and
 * shape paints, the ghost rail style, and the tooltip that names an icon-only
 * button. Button.dom.test.tsx covers names, states and clicks. */
import { render, screen } from "@testing-library/react";
import { Star } from "lucide-react";
import { beforeEach, expect, test } from "vitest";
// The real pointer and keyboard (Playwright), so CSS :hover and
// :focus-visible apply; @testing-library/user-event only fires events
import { userEvent } from "vitest/browser";
import { setTheme, THEMES, token, TRANSPARENT } from "@/test/browserColors";
import { Button } from "./Button.tsx";
import type { ButtonSize, ButtonVariant } from "./buttonStyle";

const style = (name: string) => getComputedStyle(screen.getByRole("button", { name }));
const px = (value: string) => Number.parseFloat(value);

beforeEach(() => setTheme("dark"));

const FILLED: Exclude<ButtonVariant, "ghost">[] = [
  "neutral",
  "primary",
  "secondary",
  "accent",
  "info",
  "success",
  "warning",
  "error",
];

for (const theme of THEMES) {
  // Behavior: each variant fills with its theme color and draws its label in
  // that color's matching content color, so every variant is readable.
  test(`each variant fills with its color (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        {FILLED.map((variant) => (
          <Button key={variant} label={variant} variant={variant} />
        ))}
      </>,
    );

    for (const variant of FILLED) {
      expect(style(variant).backgroundColor, variant).toBe(token(variant));
      expect(style(variant).color, variant).toBe(token(`${variant}-content`));
    }
  });
}

// Behavior: with no variant, a button is the quiet base button (a base-200
// fill); a ghost button has no fill or border until hovered.
test("the default button is base-200 and a ghost button has no fill", () => {
  render(
    <>
      <Button label="Default" />
      <Button label="Ghost" variant="ghost" />
    </>,
  );

  expect(style("Default").backgroundColor).toBe(token("base-200"));
  expect(style("Default").color).toBe(token("base-content"));
  expect(style("Ghost").backgroundColor).toBe(TRANSPARENT);
  expect(style("Ghost").borderColor).toBe(TRANSPARENT);
});

for (const theme of THEMES) {
  // Behavior: outline draws its border in the variant color and its label in
  // the variant's text color, which reads on the page in both themes; soft uses
  // a faint fill with the same text color. A filled button keeps its fill.
  test(`outline and soft label in the variant's text color (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        <Button label="Filled" variant="primary" />
        <Button label="Outline" variant="primary" outline />
        <Button label="Soft" variant="primary" soft />
      </>,
    );

    expect(style("Filled").backgroundColor).toBe(token("primary"));

    expect(style("Outline").backgroundColor).toBe(TRANSPARENT);
    expect(style("Outline").borderColor).toBe(token("primary"));
    expect(style("Outline").color).toBe(token("primary-text"));

    expect(style("Soft").color).toBe(token("primary-text"));
    expect(style("Soft").backgroundColor).not.toBe(token("primary"));
    expect(style("Soft").backgroundColor).not.toBe(TRANSPARENT);
  });
}

// Behavior: in the dark theme, primary as text is lighter than the indigo fill,
// since the indigo itself is too dark to read on the dark page.
test("dark theme primary text is lighter than the primary fill", () => {
  setTheme("dark");
  expect(token("primary-text")).not.toBe(token("primary"));
});

for (const theme of THEMES) {
  // Behavior: a neutral outline button (outline, no variant) keeps its
  // outline on hover and only gains a faint tint, rather than DaisyUI's
  // default hover, which fills it and hides the outline on the dark theme.
  test(`a neutral outline button keeps its outline on hover (${theme} theme)`, async () => {
    setTheme(theme);
    render(<Button label="Outline" outline />);
    expect(style("Outline").borderColor).toBe(token("base-content"));
    expect(style("Outline").backgroundColor).toBe(TRANSPARENT);

    await userEvent.hover(screen.getByRole("button", { name: "Outline" }));
    expect(style("Outline").borderColor).toBe(token("base-content"));
    expect(style("Outline").backgroundColor).toBe(token("base-content", 8));
  });
}

// Behavior: a subtle button (outline, no variant) has a faint border and
// dimmed label that brighten on hover, so it doesn't compete with the page.
test("a subtle button is faint until hovered", async () => {
  render(<Button label="Request Revision" outline subtle />);
  expect(style("Request Revision").borderColor).toBe(token("base-content", 15));
  expect(style("Request Revision").color).toBe(token("base-content", 70));

  await userEvent.hover(screen.getByRole("button", { name: "Request Revision" }));
  expect(style("Request Revision").borderColor).toBe(token("base-content", 30));
  expect(style("Request Revision").color).toBe(token("base-content"));
  expect(style("Request Revision").backgroundColor).toBe(token("base-content", 8));
});

// Behavior: subtle only changes a neutral outline button; with a variant the
// button keeps its variant colors.
test("subtle has no effect with a variant", () => {
  render(
    <>
      <Button label="Plain" variant="error" outline />
      <Button label="Subtle" variant="error" outline subtle />
    </>,
  );
  expect(style("Subtle").borderColor).toBe(style("Plain").borderColor);
  expect(style("Subtle").color).toBe(style("Plain").color);
});

// Behavior: an active (pressed) button looks different from the same button
// unpressed.
test("an active button looks pressed", () => {
  render(
    <>
      <Button label="Off" />
      <Button label="On" active />
    </>,
  );
  expect(style("On").backgroundColor).not.toBe(style("Off").backgroundColor);
});

// Behavior: a wide button fills its container's width, text or icon-only.
test("a wide button fills its container", () => {
  render(
    <div style={{ width: 320 }}>
      <Button label="Wide" wide />
      <Button ariaLabel="Wide icon" icon={<Star />} wide />
      <Button label="Narrow" />
    </div>,
  );
  expect(px(style("Wide").width)).toBe(320);
  expect(px(style("Wide icon").width)).toBe(320);
  expect(px(style("Narrow").width)).toBeLessThan(320);
});

/** DaisyUI's field heights at --size-field 0.25rem, and the icon box per size. */
const SIZES: Record<ButtonSize, { height: number; icon: number; iconSide: number }> = {
  xs: { height: 24, icon: 12, iconSide: 6 },
  sm: { height: 32, icon: 18, iconSide: 10 },
  md: { height: 40, icon: 20, iconSide: 12 },
  lg: { height: 48, icon: 24, iconSide: 16 },
};
const sizes = Object.keys(SIZES) as ButtonSize[];

// Behavior: each size is a different height, and its icon grows with it, so
// an icon never looks too big or too small for its button. Icon-only buttons
// are square at that height.
test("each size sets the height, and the icon scales with it", () => {
  render(
    <>
      {sizes.map((size) => (
        <span key={size}>
          <Button label={`Text ${size}`} size={size} icon={<Star />} />
          <Button ariaLabel={`Icon ${size}`} size={size} icon={<Star />} />
        </span>
      ))}
    </>,
  );

  for (const size of sizes) {
    const { height, icon } = SIZES[size];
    expect(px(style(`Text ${size}`).height), size).toBe(height);
    const square = style(`Icon ${size}`);
    expect([px(square.width), px(square.height)], size).toEqual([height, height]);
    for (const name of [`Text ${size}`, `Icon ${size}`]) {
      const svg = screen.getByRole("button", { name }).querySelector("svg")!;
      const box = svg.getBoundingClientRect();
      expect([box.width, box.height], name).toEqual([icon, icon]);
    }
  }
});

// Behavior: next to an icon, a button's padding is about 3/4 of the text
// side's, on whichever side the icon is, so the button looks balanced.
test("the icon side of an icon-and-text button has less padding", () => {
  render(
    <>
      {sizes.map((size) => (
        <span key={size}>
          <Button label={`Left ${size}`} size={size} icon={<Star />} />
          <Button label={`Right ${size}`} size={size} icon={<Star />} iconPosition="right" />
          <Button label={`None ${size}`} size={size} />
        </span>
      ))}
    </>,
  );

  for (const size of sizes) {
    const textSide = px(style(`None ${size}`).paddingLeft);
    expect(px(style(`None ${size}`).paddingRight), size).toBe(textSide);
    expect(px(style(`Left ${size}`).paddingLeft), size).toBe(SIZES[size].iconSide);
    expect(px(style(`Left ${size}`).paddingRight), size).toBe(textSide);
    expect(px(style(`Right ${size}`).paddingRight), size).toBe(SIZES[size].iconSide);
    expect(px(style(`Right ${size}`).paddingLeft), size).toBe(textSide);
    expect(SIZES[size].iconSide, size).toBeLessThan(textSide);
  }
});

// Behavior: an icon-only button is a rounded square by default, or a circle
// with shape="circle".
test("icon-only buttons are squares, or circles with shape=circle", () => {
  render(
    <>
      <Button ariaLabel="Square" icon={<Star />} />
      <Button ariaLabel="Circle" icon={<Star />} shape="circle" />
    </>,
  );
  const square = style("Square");
  const circle = style("Circle");
  expect(square.width).toBe(square.height);
  expect(circle.width).toBe(circle.height);
  expect(px(square.borderTopLeftRadius)).toBeLessThan(px(square.width) / 2);
  expect(px(circle.borderTopLeftRadius)).toBeGreaterThanOrEqual(px(circle.width) / 2);
});

// Behavior: a ghost icon button (the rail style) is muted until hovered,
// shows primary text only when active, and stays at full strength with
// muted={false}, as the header bell does.
test("a ghost icon button is muted until hovered, primary when active, full with muted=false", async () => {
  render(
    <>
      <Button ariaLabel="Muted" variant="ghost" icon={<Star />} />
      <Button ariaLabel="Active" variant="ghost" icon={<Star />} active />
      <Button ariaLabel="Unmuted" variant="ghost" icon={<Star />} muted={false} />
    </>,
  );

  expect(style("Muted").color).toBe(token("base-content", 60));
  expect(style("Muted").backgroundColor).toBe(TRANSPARENT);
  expect(style("Active").color).toBe(token("primary-text"));
  expect(style("Active").backgroundColor).toBe(token("primary", 15));
  expect(style("Unmuted").color).toBe(token("base-content"));

  await userEvent.hover(screen.getByRole("button", { name: "Muted" }));
  expect(style("Muted").color).toBe(token("base-content"));
});

const tooltipOpacity = (name: string) =>
  getComputedStyle(screen.getByRole("button", { name }).parentElement!, "::before").opacity;

// Behavior: an icon-only button's name shows as a tooltip on hover and when
// the button has keyboard focus, and is hidden otherwise, so sighted mouse
// and keyboard users both learn what it does. A disabled one still shows it
// on hover.
test("an icon-only button shows its tooltip on hover and on keyboard focus", async () => {
  render(
    <>
      <Button ariaLabel="Notifications" icon={<Star />} />
      <Button ariaLabel="Unavailable" icon={<Star />} disabled />
      <Button ariaLabel="Other" icon={<Star />} />
    </>,
  );
  const tip = screen.getByRole("button", { name: "Notifications" }).parentElement!;
  expect(getComputedStyle(tip, "::before").content).toBe('"Notifications"');
  expect(tooltipOpacity("Notifications")).toBe("0");

  await userEvent.hover(screen.getByRole("button", { name: "Notifications" }));
  expect(tooltipOpacity("Notifications")).toBe("1");
  expect(tooltipOpacity("Other")).toBe("0");

  await userEvent.hover(screen.getByRole("button", { name: "Unavailable" }).parentElement!);
  expect(tooltipOpacity("Unavailable")).toBe("1");
  expect(tooltipOpacity("Notifications")).toBe("0");

  await userEvent.unhover(screen.getByRole("button", { name: "Unavailable" }).parentElement!);
  await userEvent.tab();
  expect(screen.getByRole("button", { name: "Notifications" })).toHaveFocus();
  expect(tooltipOpacity("Notifications")).toBe("1");
  expect(tooltipOpacity("Other")).toBe("0");
});

// Behavior: the tooltip opens on the side tooltipPlacement names (top by
// default), clear of the button.
test("the tooltip opens on the side tooltipPlacement names", async () => {
  const placements = ["top", "bottom", "left", "right"] as const;
  render(
    <div style={{ padding: 80, display: "flex", gap: 80 }}>
      {placements.map((placement) => (
        <Button key={placement} ariaLabel={placement} icon={<Star />} tooltipPlacement={placement} />
      ))}
      <Button ariaLabel="default" icon={<Star />} />
    </div>,
  );
  // The tooltip is the wrapper's ::before, which has no box to measure, so
  // read how DaisyUI places it: it's pushed a full button length plus a gap
  // away from the opposite edge (a top tooltip sits that far above the
  // wrapper's bottom edge), so the side whose opposite offset clears the
  // button is where it opened.
  const sideOf = (name: string) => {
    const wrapper = screen.getByRole("button", { name }).parentElement!;
    const { width, height } = wrapper.getBoundingClientRect();
    const tip = getComputedStyle(wrapper, "::before");
    const sides = [
      ["top", px(tip.bottom) > height],
      ["bottom", px(tip.top) > height],
      ["left", px(tip.right) > width],
      ["right", px(tip.left) > width],
    ] as const;
    return sides.filter(([, clear]) => clear).map(([side]) => side);
  };

  for (const name of [...placements, "default"]) {
    await userEvent.hover(screen.getByRole("button", { name }));
    expect(sideOf(name), name).toEqual([name === "default" ? "top" : name]);
  }
});
