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

/* The Builder states review page, in a real browser with the app's CSS. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { setTheme, token } from "@/test/browserColors";
import { BuilderStatesHarness } from "./BuilderStatesHarness";

// Behavior: the page opens on the empty canvas, its toolbar sits above a
// line divider, and a state button swaps the Builder to that state.
test("the state toolbar is divided by line, and a state button switches state", async () => {
  setTheme("dark");
  render(<BuilderStatesHarness />);
  const toolbar = screen.getByRole("heading", { name: "Builder states (dev)" }).parentElement!;

  expect(getComputedStyle(toolbar).borderBottomColor).toBe(token("line"));
  const pressed = () => screen.getAllByRole("button", { pressed: true });
  expect(pressed()).toHaveLength(1);

  const others = screen.getAllByRole("button", { pressed: false });
  await userEvent.click(others[0]);
  expect(others[0]).toHaveAttribute("aria-pressed", "true");
});
