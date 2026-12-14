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

/* The header's user menu: the theme picker, and where the profile name shows. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// jsdom has no matchMedia; the theme picker reads it, and the header reads the
// window width. The OS is light here, and the width is set per test.
const viewport = vi.hoisted(() => ({ width: 1280 }));
vi.stubGlobal("matchMedia", (query: string) => {
  const min = Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? NaN);
  return {
    matches: Number.isNaN(min) ? false : viewport.width >= min,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  };
});

const { Header } = await import("./Header");
const { setThemeChoice } = await import("@/lib/useTheme");
const { setCurrentUser } = await import("@/features/auth");
const { usePageHeader } = await import("./store/pageHeader");

const renderHeader = () => render(<Header title="Chat" onLogout={() => {}} />);
const picker = () => screen.getByRole("group", { name: "Theme" });

beforeEach(() => {
  localStorage.clear();
  setThemeChoice("system");
  viewport.width = 1280;
  setCurrentUser(null);
});

afterEach(() => {
  document.documentElement.removeAttribute("data-theme");
});

test("the picker is named Theme and offers System, Light and Dark, with the current choice checked", () => {
  renderHeader();
  const options = within(picker()).getAllByRole("radio");
  expect(options.map((o) => o.getAttribute("value"))).toEqual(["system", "light", "dark"]);
  expect(within(picker()).getByRole("radio", { name: "System" })).toBeChecked();
  expect(within(picker()).getByRole("radio", { name: "Dark" })).not.toBeChecked();
});

test.each([
  ["Light", "light"],
  ["Dark", "dark"],
])("choosing %s checks it, applies it and saves it", async (name, value) => {
  const user = userEvent.setup();
  renderHeader();

  await user.click(within(picker()).getByRole("radio", { name }));

  expect(within(picker()).getByRole("radio", { name })).toBeChecked();
  expect(document.documentElement).toHaveAttribute("data-theme", value);
  expect(localStorage.getItem("prometheus-theme")).toBe(value);
});

test("the arrow keys move the choice, as in any radio group", async () => {
  const user = userEvent.setup();
  renderHeader();

  await user.click(within(picker()).getByRole("radio", { name: "Light" }));
  await user.keyboard("{ArrowRight}");

  expect(within(picker()).getByRole("radio", { name: "Dark" })).toBeChecked();
  expect(document.documentElement).toHaveAttribute("data-theme", "dark");
});

// The name is on the page once at each width, so a lookup by it (as the
// full-stack sign-in test does) finds one element: in the bar from md, and in
// the menu below it, not both with one hidden.
test.each([
  ["from md, in the bar", 768, "button"],
  ["below md, in the menu", 375, "menu"],
] as const)("the profile name shows once, %s", (_, width, where) => {
  viewport.width = width;
  setCurrentUser({ identifier: "e2e-admin", role: "admin", provider: "local" });
  renderHeader();

  const names = screen.getAllByText("e2e-admin", { exact: true });
  expect(names).toHaveLength(1);
  const account = screen.getByRole("button", { name: "Account: e2e-admin" });
  expect(account.contains(names[0])).toBe(where === "button");
});

/** A page under a nav section, as the Workflow Builder is under Workflows. */
function BuilderPage() {
  usePageHeader({ trail: ["Workflow Builder"] });
  return null;
}

test("a page's trail follows the section crumb, and only the last crumb is current", () => {
  render(
    <>
      <Header title="Workflows" onLogout={() => {}} />
      <BuilderPage />
    </>,
  );
  const crumbs = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
  expect(crumbs.getByText("Workflows")).not.toHaveAttribute("aria-current");
  expect(crumbs.getByText("Workflow Builder")).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("heading", { level: 1, name: "Workflow Builder" })).toBeInTheDocument();
  expect(document.title).toBe("Workflow Builder · Prometheus");
});

test("the tab shows the page title and the app name, or the app name alone with no title", () => {
  const { rerender } = render(<Header title="Approval Queue" onLogout={() => {}} />);
  expect(document.title).toBe("Approval Queue · Prometheus");
  rerender(<Header title="" onLogout={() => {}} />);
  expect(document.title).toBe("Prometheus");
});

// review-panel TECH-4: signed out there is no header to set the title
test("leaving the app (the header unmounts, as on logout) puts the tab back to the app's name", () => {
  const { rerender, unmount } = render(<Header title="Approval Queue" onLogout={() => {}} />);
  rerender(<Header title="Workflows" onLogout={() => {}} />);
  expect(document.title).toBe("Workflows · Prometheus");
  unmount();
  expect(document.title).toBe("Prometheus");
});
