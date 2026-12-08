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

/* The theme picker in the header's user menu. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// jsdom has no matchMedia; the theme picker reads it. The OS is light here.
vi.stubGlobal("matchMedia", (query: string) => ({
  matches: false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
}));

const { Header } = await import("./Header");
const { setThemeChoice } = await import("@/lib/useTheme");

const renderHeader = () => render(<Header title="Chat" onLogout={() => {}} />);
const picker = () => screen.getByRole("group", { name: "Theme" });

beforeEach(() => {
  localStorage.clear();
  setThemeChoice("system");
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
