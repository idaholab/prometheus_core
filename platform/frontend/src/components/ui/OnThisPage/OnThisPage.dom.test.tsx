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

/* OnThisPage: jumping to a section and focusing its heading, the highlight
 * following the scroll, and keyboard use. jsdom has no layout, so each test
 * says where the sections sit. OnThisPage.browser.test.tsx scrolls for real. */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { OnThisPage, type OnThisPageSection } from "./OnThisPage.tsx";

const SECTIONS: OnThisPageSection[] = [
  { id: "name", label: "Org name" },
  { id: "logo", label: "Org logo" },
  { id: "theme", label: "Default theme" },
];

let reducedMotion = false;
const scrollIntoView = vi.fn();
/** Where each section's top sits below the viewport's top; jsdom has no layout. */
let tops: Record<string, number> = {};

beforeEach(() => {
  reducedMotion = false;
  scrollIntoView.mockClear();
  // jsdom has neither
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: reducedMotion && query.includes("reduce") }));
  Element.prototype.scrollIntoView = scrollIntoView;
  tops = { name: 0, logo: 600, theme: 1200 };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return { top: tops[this.id] ?? 0 } as DOMRect;
  });
  window.innerHeight = 800;
  window.scrollY = 0;
  Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, value: 2000 });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A settings page: each section a <section> with an h2, then the list. */
function Page({ sections = SECTIONS }: { sections?: OnThisPageSection[] }) {
  return (
    <>
      {SECTIONS.map((section) => (
        <section key={section.id} id={section.id}>
          <h2>{section.label}</h2>
        </section>
      ))}
      <OnThisPage sections={sections} />
    </>
  );
}

/** Puts each section's top at the given distance below the top of the viewport. */
function placeTops(next: Record<string, number>) {
  tops = next;
}

const list = () => screen.getByRole("navigation", { name: "On this page" });
const link = (name: string) => within(list()).getByRole("link", { name });
const current = () =>
  within(list())
    .getAllByRole("link")
    .filter((a) => a.getAttribute("aria-current"));

function scrollTo(y: number) {
  window.scrollY = y;
  act(() => {
    fireEvent.scroll(window);
  });
}

// Behavior: it's a navigation landmark named "On this page", with a link to
// each section's id, and the first section is current to begin with.
test("lists each section as a link, the first one current", () => {
  render(<Page />);

  expect(
    within(list())
      .getAllByRole("link")
      .map((a) => a.getAttribute("href")),
  ).toEqual(["#name", "#logo", "#theme"]);
  expect(current()).toEqual([link("Org name")]);
  expect(link("Org name")).toHaveAttribute("aria-current", "location");
});

// Behavior: clicking a section scrolls it to the top, smoothly, moves focus to
// its heading (made focusable for it) and makes it current.
test("clicking a section scrolls to it and focuses its heading", async () => {
  const user = userEvent.setup();
  render(<Page />);

  await user.click(link("Org logo"));

  const logo = document.getElementById("logo")!;
  expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
  expect(scrollIntoView.mock.contexts[0]).toBe(logo);
  const heading = within(logo).getByRole("heading", { name: "Org logo" });
  expect(heading).toHaveFocus();
  expect(heading).toHaveAttribute("tabindex", "-1");
  expect(heading).toHaveAttribute("data-on-this-page-target");
  expect(current()).toEqual([link("Org logo")]);
});

// Behavior: with reduced motion on, the jump is instant.
test("jumps without animation when reduced motion is on", async () => {
  reducedMotion = true;
  const user = userEvent.setup();
  render(<Page />);

  await user.click(link("Default theme"));
  expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "start" });
});

// Behavior: a target that is itself a heading gets focus, one with no heading
// in it gets focus itself, and a tabindex already set is kept.
test("focuses the target itself when it's a heading or has none", async () => {
  const user = userEvent.setup();
  render(
    <>
      <h2 id="title">Title</h2>
      <div id="plain">No heading here</div>
      <h3 id="kept" tabIndex={0}>
        Kept
      </h3>
      <OnThisPage
        sections={[
          { id: "title", label: "Title" },
          { id: "plain", label: "Plain" },
          { id: "kept", label: "Kept" },
        ]}
      />
    </>,
  );

  await user.click(link("Title"));
  expect(screen.getByRole("heading", { name: "Title" })).toHaveFocus();

  await user.click(link("Plain"));
  expect(screen.getByText("No heading here")).toHaveFocus();

  await user.click(link("Kept"));
  expect(screen.getByRole("heading", { name: "Kept" })).toHaveFocus();
  expect(screen.getByRole("heading", { name: "Kept" })).toHaveAttribute("tabindex", "0");
  expect(screen.getByRole("heading", { name: "Kept" })).not.toHaveAttribute("data-on-this-page-target");
});

// Behavior: a link whose section isn't on the page is an ordinary hash link:
// nothing scrolls by script and the highlight stays.
test("a link to a missing section is left to the browser", async () => {
  const user = userEvent.setup();
  render(
    <OnThisPage
      sections={[
        { id: "gone", label: "Gone" },
        { id: "also-gone", label: "Also gone" },
      ]}
    />,
  );

  await user.click(link("Also gone"));
  expect(scrollIntoView).not.toHaveBeenCalled();
  expect(current()).toEqual([link("Gone")]);
});

// Behavior: as the page scrolls, the current section is the last one whose top
// has reached the top quarter of the viewport.
test("the highlight follows the scroll", () => {
  render(<Page />);
  placeTops({ name: 0, logo: 600, theme: 1200 });
  scrollTo(10);
  expect(current()).toEqual([link("Org name")]);

  placeTops({ name: -500, logo: 100, theme: 700 });
  scrollTo(500);
  expect(current()).toEqual([link("Org logo")]);

  // A resize can move the sections too
  placeTops({ name: -1000, logo: -400, theme: 150 });
  act(() => {
    fireEvent(window, new Event("resize"));
  });
  expect(current()).toEqual([link("Default theme")]);
});

// Behavior: at the bottom of the page the last section is current, even when
// it's too short to reach the top quarter.
test("the last section is current at the end of the page", () => {
  render(<Page />);
  placeTops({ name: -1000, logo: -200, theme: 500 });

  scrollTo(1200); // scrollHeight 2000 − innerHeight 800
  expect(current()).toEqual([link("Default theme")]);
});

// Behavior: a clicked section stays current while its jump scrolls the page,
// until the person scrolls again with the wheel, touch or the keyboard, or
// the jump's scroll ends.
test("a clicked section stays current until the next scroll by hand", async () => {
  const user = userEvent.setup();
  render(<Page />);
  placeTops({ name: -1000, logo: -200, theme: 500 });

  await user.click(link("Default theme"));
  placeTops({ name: -500, logo: 100, theme: 700 });
  scrollTo(500);
  expect(current()).toEqual([link("Default theme")]);

  // A key that doesn't scroll keeps it
  fireEvent.keyDown(window, { key: "a" });
  scrollTo(501);
  expect(current()).toEqual([link("Default theme")]);

  fireEvent.wheel(window);
  scrollTo(502);
  expect(current()).toEqual([link("Org logo")]);

  await user.click(link("Default theme"));
  fireEvent.touchMove(window);
  scrollTo(503);
  expect(current()).toEqual([link("Org logo")]);

  await user.click(link("Default theme"));
  fireEvent.keyDown(window, { key: "ArrowUp" });
  scrollTo(504);
  expect(current()).toEqual([link("Org logo")]);

  // The jump's scroll ending hands it back, so a scrollbar drag moves it
  await user.click(link("Default theme"));
  fireEvent(window, new Event("scrollend"));
  scrollTo(505);
  expect(current()).toEqual([link("Org logo")]);
});

// Behavior: on a page that scrolls inside a panel rather than the window, the
// highlight is worked out from the panel's scroll position and top.
test("follows a scrolling panel", () => {
  render(
    <div id="panel" role="region" aria-label="Settings content" style={{ overflowY: "auto" }}>
      <div style={{ overflowY: "visible" }}>
        <Page />
      </div>
    </div>,
  );
  const panel = screen.getByRole("region", { name: "Settings content" });
  Object.defineProperties(panel, {
    scrollHeight: { configurable: true, value: 1500 },
    clientHeight: { configurable: true, value: 400 },
    scrollTop: { configurable: true, writable: true, value: 300 },
  });
  placeTops({ panel: 100, name: -200, logo: 150, theme: 600 });

  act(() => {
    fireEvent.scroll(panel);
  });
  // logo is 50px below the panel's top, inside its top quarter (100px)
  expect(current()).toEqual([link("Org logo")]);

  panel.scrollTop = 1100; // the end: 1500 − 400
  act(() => {
    fireEvent.scroll(panel);
  });
  expect(current()).toEqual([link("Default theme")]);
});

// Behavior: with the keyboard, Tab reaches each link in order with a visible
// focus ring, and Enter jumps to the section and focuses its heading.
test("works with the keyboard", async () => {
  const user = userEvent.setup();
  render(<Page />);

  await user.tab();
  expect(link("Org name")).toHaveFocus();
  expect(link("Org name").className).toContain("focus-visible:outline-primary-mark");
  await user.tab();
  expect(link("Org logo")).toHaveFocus();

  await user.keyboard("{Enter}");
  expect(screen.getByRole("heading", { name: "Org logo" })).toHaveFocus();
  expect(current()).toEqual([link("Org logo")]);
});

// Behavior: with no sections it renders the empty column without breaking.
test("an empty list renders nothing current", () => {
  render(<OnThisPage sections={[]} />);
  expect(within(list()).queryAllByRole("link")).toHaveLength(0);
});

// Behavior: it stops listening once it's gone. Each listener is removed with
// the same handler and capture flag it was added with, since a mismatched
// capture flag leaves the listener in place.
test("removes its listeners on unmount", () => {
  const capture = (options?: boolean | AddEventListenerOptions) =>
    typeof options === "boolean" ? options : Boolean(options?.capture);
  const add = vi.spyOn(window, "addEventListener");
  const remove = vi.spyOn(window, "removeEventListener");
  const { unmount } = render(<Page />);
  const added = add.mock.calls.map(([type, handler, options]) => [type, handler, capture(options)]);
  unmount();
  const removed = remove.mock.calls.map(([type, handler, options]) => [type, handler, capture(options)]);

  expect(added.map(([type]) => type)).toEqual(
    expect.arrayContaining(["scroll", "scrollend", "resize", "wheel", "touchmove", "keydown"]),
  );
  expect(removed).toEqual(expect.arrayContaining(added));
});

/** The page with a section that may render after the list does. */
function LatePage({ show, sections }: { show: boolean; sections: OnThisPageSection[] }) {
  return (
    <>
      {show && (
        <section id="later">
          <h2>Later</h2>
        </section>
      )}
      <Page sections={sections} />
    </>
  );
}

// Behavior: a section that renders after the list is tracked once it's there.
test("tracks a section that renders later", () => {
  const sections = [...SECTIONS, { id: "later", label: "Later" }];
  const { rerender } = render(<LatePage show={false} sections={sections} />);
  rerender(<LatePage show sections={sections} />);

  placeTops({ name: -1500, logo: -900, theme: -300, later: 100 });
  scrollTo(500);
  expect(current()).toEqual([link("Later")]);
});

// Behavior: new sections drop the pin a click left on the old ones, so the
// highlight follows the scroll again.
test("new sections drop the pin", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<LatePage show sections={[...SECTIONS, { id: "later", label: "Later" }]} />);
  placeTops({ name: -1500, logo: -900, theme: -300, later: 100 });

  await user.click(link("Org name"));
  scrollTo(500);
  expect(current()).toEqual([link("Org name")]);

  rerender(<LatePage show sections={SECTIONS} />);
  expect(current()).toEqual([link("Default theme")]);
});
