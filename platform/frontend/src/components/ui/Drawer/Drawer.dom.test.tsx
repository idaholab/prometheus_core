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

/* The drawer's dialog semantics and focus handling (WCAG 2.1 AA): focus moves
 * in on open, Tab stays inside, Escape closes, and focus returns to the toggle. */
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { Drawer } from "./Drawer";

function Harness({ docked = false }: { docked?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button aria-controls="d" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Toggle
      </button>
      <button>Outside</button>
      <Drawer
        id="d"
        label="Things"
        side="left"
        open={open}
        onClose={() => setOpen(false)}
        widthClass="md:w-64"
        docked={docked}
      >
        <button onClick={() => setOpen(false)}>Close</button>
        <div data-drawer-focus>
          <a href="#one">One</a>
          <a href="#two">Two</a>
        </div>
        <input
          aria-label="Rename"
          onKeyDown={(e) => {
            if (e.key === "Escape") e.preventDefault();
          }}
        />
      </Drawer>
    </>
  );
}

const dialog = () => screen.getByRole("dialog", { hidden: true, name: "Things" });

test("opening moves focus to the first item in the focus region, and Tab wraps inside", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.click(screen.getByRole("button", { name: "Toggle" }));

  expect(dialog()).toHaveAttribute("aria-modal", "true");
  expect(screen.getByRole("link", { name: "One" })).toHaveFocus();
  await user.tab();
  await user.tab();
  expect(screen.getByRole("textbox", { name: "Rename" })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  await user.tab({ shift: true });
  expect(screen.getByRole("textbox", { name: "Rename" })).toHaveFocus();
});

test("Escape closes it and focus returns to the toggle", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  const toggle = screen.getByRole("button", { name: "Toggle" });
  await user.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");

  await user.keyboard("{Escape}");
  expect(dialog()).toHaveClass("invisible");
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle).toHaveFocus();
});

test("a close button inside also returns focus to the toggle", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.click(screen.getByRole("button", { name: "Toggle" }));
  await user.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.getByRole("button", { name: "Toggle" })).toHaveFocus();
});

test("Escape that a field inside handles itself leaves the drawer open", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.click(screen.getByRole("button", { name: "Toggle" }));
  await user.click(screen.getByRole("textbox", { name: "Rename" }));
  await user.keyboard("{Escape}");
  expect(dialog()).toHaveClass("visible");
});

test("docked, it is a plain landmark: no dialog, no focus move, Escape does nothing", async () => {
  const user = userEvent.setup();
  render(<Harness docked />);
  const toggle = screen.getByRole("button", { name: "Toggle" });
  await user.click(toggle);

  expect(screen.queryByRole("dialog", { hidden: true })).not.toBeInTheDocument();
  expect(screen.getByRole("complementary", { name: "Things" })).toBeInTheDocument();
  expect(toggle).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(toggle).toHaveAttribute("aria-expanded", "true");
});

test("with nothing to focus in its focus region, opening focuses the drawer's first control", () => {
  render(
    <Drawer id="d" label="Things" side="left" open onClose={() => {}} widthClass="md:w-64">
      <button>Close</button>
      <p data-drawer-focus>No Active Jobs</p>
    </Drawer>,
  );
  expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
});

test("Tab in a drawer with nothing focusable doesn't move focus or close it", async () => {
  const user = userEvent.setup();
  render(
    <Drawer id="d" label="Things" side="left" open onClose={() => {}} widthClass="md:w-64">
      <p>No Active Jobs</p>
    </Drawer>,
  );
  const before = document.activeElement;
  await user.keyboard("{Tab}");
  expect(document.activeElement).toBe(before);
  expect(dialog()).toHaveClass("visible");
});
