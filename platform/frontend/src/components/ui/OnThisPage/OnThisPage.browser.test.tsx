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

/* OnThisPage in a real browser, with the app's CSS: the highlight following a
 * real scroll, hidden below 1024px, the jumped-to heading drawing no focus
 * ring, and its colors and sizes in both themes
 * (Figma F′.4 2431:3308, G′.6 2490:3625). OnThisPage.dom.test.tsx covers
 * the jump, focus and keyboard. */
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { contrastRatio, setTheme, THEMES, token } from "@/test/browserColors";
import { OnThisPage } from "./OnThisPage.tsx";

const SECTIONS = [
  { id: "name", label: "Org name" },
  { id: "logo", label: "Org logo" },
  { id: "theme", label: "Default theme" },
];

beforeEach(async () => {
  await page.viewport(1280, 600);
});

afterEach(async () => {
  await page.viewport(414, 896);
});

/** A settings page that scrolls in its own panel, as the app's content area
 * does: two tall sections and a short last one, with the list beside them. */
function renderPage() {
  render(
    <div role="region" aria-label="Settings content" className="h-[500px] overflow-y-auto bg-base-100">
      <div className="flex gap-10 p-6">
        <div className="flex w-180 flex-col gap-5">
          {SECTIONS.map((section, i) => (
            <section key={section.id} id={section.id} style={{ height: i < 2 ? 600 : 150 }}>
              <h2>{section.label}</h2>
            </section>
          ))}
        </div>
        <OnThisPage sections={SECTIONS} className="sticky top-6 self-start" />
      </div>
    </div>,
  );
  return screen.getByRole("region", { name: "Settings content" });
}

const list = () => screen.getByRole("navigation", { name: "On this page" });
const link = (name: string) => within(list()).getByRole("link", { name });
const currentLabel = () =>
  within(list())
    .getAllByRole("link")
    .find((a) => a.hasAttribute("aria-current"))?.textContent;

/** Scrolls the panel and waits for the scroll event to reach the list. */
async function scrollPanel(panel: HTMLElement, top: number) {
  panel.scrollTop = top;
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
}

// Behavior: the highlight follows the panel's scroll, and at the bottom the
// short last section is current, though its top never reaches the top quarter.
test("the highlight follows a real scroll, down to the short last section", async () => {
  const panel = renderPage();
  expect(currentLabel()).toBe("Org name");

  await scrollPanel(panel, 700);
  expect(currentLabel()).toBe("Org logo");

  await scrollPanel(panel, panel.scrollHeight);
  expect(currentLabel()).toBe("Default theme");
});

// Behavior: clicking a section scrolls the panel to it, focuses its heading,
// and the short last section stays current where the page can't bring it up.
test("clicking a section scrolls the panel to it", async () => {
  const panel = renderPage();

  await userEvent.click(link("Default theme"));
  await expect.poll(() => panel.scrollTop).toBe(panel.scrollHeight - panel.clientHeight);
  expect(screen.getByRole("heading", { name: "Default theme" })).toHaveFocus();
  expect(currentLabel()).toBe("Default theme");

  await userEvent.click(link("Org logo"));
  await expect
    .poll(
      () => document.getElementById("logo")!.getBoundingClientRect().top - panel.getBoundingClientRect().top,
    )
    .toBeCloseTo(0, 0);
  expect(currentLabel()).toBe("Org logo");
});

// Behavior: hidden below 1024px, where there's no room beside the form, and
// shown from 1024px up.
test("is hidden below 1024px", async () => {
  renderPage();
  await page.viewport(1023, 600);
  expect(screen.queryByRole("navigation", { name: "On this page" })).not.toBeInTheDocument();

  await page.viewport(1024, 600);
  expect(list()).toBeVisible();
});

// Behavior: the sizes from Figma: a 200px column, a 10px semibold caps title,
// 13px items with a 2px left rule, 12px in from it, 4px apart.
test("matches the Figma sizes", () => {
  renderPage();
  const nav = list();
  const title = getComputedStyle(within(nav).getByText("On this page"));
  const item = getComputedStyle(link("Org logo"));

  expect(nav.getBoundingClientRect().width).toBe(200);
  expect(title.fontSize).toBe("10px");
  expect(title.fontWeight).toBe("600");
  expect(title.textTransform).toBe("uppercase");
  expect(title.letterSpacing).toBe("1.5px");
  expect(item.fontSize).toBe("13px");
  expect(item.borderLeftWidth).toBe("2px");
  expect(item.paddingLeft).toBe("12px");
  expect(link("Org logo").getBoundingClientRect().top - link("Org name").getBoundingClientRect().bottom).toBe(
    4,
  );
});

for (const theme of THEMES) {
  // Behavior: the current item is full-strength semibold text on a -mark rule,
  // which passes 3:1; the others are 70% text on a faint 10% rule. Every text
  // passes 4.5:1 on the page and on panels.
  test(`colors and contrast (${theme} theme)`, () => {
    setTheme(theme);
    renderPage();
    const current = getComputedStyle(link("Org name"));
    const other = getComputedStyle(link("Org logo"));
    const title = getComputedStyle(within(list()).getByText("On this page"));

    expect(current.borderLeftColor).toBe(token("primary-mark"));
    expect(current.color).toBe(token("base-content"));
    expect(current.fontWeight).toBe("600");
    expect(other.borderLeftColor).toBe(token("line"));
    expect(other.color).toBe(token("content-muted"));
    expect(other.fontWeight).toBe("400");
    expect(title.color).toBe(token("content-muted"));

    for (const surface of ["base-100", "base-200"]) {
      expect(contrastRatio(other.color, token(surface))).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(title.color, token(surface))).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(current.borderLeftColor, token(surface))).toBeGreaterThanOrEqual(3);
    }
  });
}

// Behavior: a focused link shows a 2px primary-mark focus ring.
test("shows a focus ring", async () => {
  renderPage();
  await userEvent.tab();
  const style = getComputedStyle(link("Org name"));

  expect(link("Org name")).toHaveFocus();
  expect(style.outlineStyle).toBe("solid");
  expect(style.outlineWidth).toBe("2px");
  expect(style.outlineColor).toBe(token("primary-mark"));
});

// Behavior: the heading a jump moves focus to takes focus with no ring, by
// mouse or keyboard, since it isn't a control and the current item already
// shows where you are.
test("the jumped-to heading takes focus with no ring", async () => {
  renderPage();

  await userEvent.click(link("Org logo"));
  const heading = screen.getByRole("heading", { name: "Org logo" });
  expect(document.activeElement).toBe(heading);
  expect(getComputedStyle(heading).outlineStyle).toBe("none");

  link("Default theme").focus();
  await userEvent.keyboard("{Enter}");
  const last = screen.getByRole("heading", { name: "Default theme" });
  expect(document.activeElement).toBe(last);
  expect(getComputedStyle(last).outlineStyle).toBe("none");
});

// Behavior: a heading with its own tabindex belongs to the page, so a jump
// leaves its focus style alone and the browser's ring still shows.
test("a heading with its own tabindex keeps its focus ring", async () => {
  render(
    <>
      <h2 id="kept" tabIndex={0}>
        Kept
      </h2>
      <OnThisPage sections={[{ id: "kept", label: "Kept" }]} />
    </>,
  );

  within(list()).getByRole("link", { name: "Kept" }).focus();
  await userEvent.keyboard("{Enter}");
  const heading = screen.getByRole("heading", { name: "Kept" });
  expect(document.activeElement).toBe(heading);
  expect(heading).not.toHaveAttribute("data-on-this-page-target");
  expect(getComputedStyle(heading).outlineStyle).not.toBe("none");
});
