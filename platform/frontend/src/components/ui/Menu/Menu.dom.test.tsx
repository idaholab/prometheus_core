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

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Plus } from "lucide-react";
import { expect, test, vi } from "vitest";
import { MenuButton, type MenuEntry } from "./Menu";

function setup(status?: string) {
  const attach = vi.fn();
  const pickA = vi.fn();
  const pickB = vi.fn();
  const onOpen = vi.fn();
  const entries: MenuEntry[] = [
    { label: "Attach files", onSelect: attach },
    { kind: "divider" },
    {
      kind: "group",
      label: "Use a workflow",
      // Beside the heading, not part of the group's name
      hint: <kbd>/</kbd>,
      status,
      items: status
        ? []
        : [
            { label: "Alpha", hint: "v1.0", onSelect: pickA },
            { label: "Beta", hint: "v2.0", onSelect: pickB },
          ],
    },
  ];
  render(<MenuButton ariaLabel="Add" icon={<Plus />} entries={entries} onOpen={onOpen} />);
  return { attach, pickA, pickB, onOpen, button: screen.getByRole("button", { name: "Add" }) };
}

test("the button opens the menu on its first item and says it's open", async () => {
  const user = userEvent.setup();
  const { button, onOpen } = setup();
  expect(button).toHaveAttribute("aria-haspopup", "menu");
  expect(button).toHaveAttribute("aria-expanded", "false");

  await user.click(button);

  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(onOpen).toHaveBeenCalledTimes(1);
  const menu = screen.getByRole("menu", { name: "Add" });
  expect(within(menu).getByRole("menuitem", { name: "Attach files" })).toHaveFocus();
  // The group is named by its heading, and an item's hint is part of its name
  const group = within(menu).getByRole("group", { name: "Use a workflow" });
  expect(within(group).getByRole("menuitem", { name: "Alpha v1.0" })).toBeInTheDocument();
});

test("the arrow keys move across groups and wrap; Enter picks and returns focus", async () => {
  const user = userEvent.setup();
  const { button, pickB } = setup();
  await user.click(button);

  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("menuitem", { name: "Alpha v1.0" })).toHaveFocus();
  await user.keyboard("{ArrowDown}{ArrowDown}");
  expect(screen.getByRole("menuitem", { name: "Attach files" })).toHaveFocus();
  await user.keyboard("{ArrowUp}");
  expect(screen.getByRole("menuitem", { name: "Beta v2.0" })).toHaveFocus();
  await user.keyboard("{Home}");
  expect(screen.getByRole("menuitem", { name: "Attach files" })).toHaveFocus();
  await user.keyboard("{End}{Enter}");

  expect(pickB).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(button).toHaveFocus();
});

test("Escape closes the menu and returns focus to the button; Tab closes it too", async () => {
  const user = userEvent.setup();
  const { button } = setup();
  await user.click(button);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(button).toHaveFocus();

  await user.keyboard("{ArrowUp}");
  expect(screen.getByRole("menuitem", { name: "Beta v2.0" })).toHaveFocus();
  await user.tab();
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

test("a click outside closes the menu", async () => {
  const user = userEvent.setup();
  const { button } = setup();
  await user.click(button);
  await user.click(document.body);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

test("a group's status shows under its heading, announced, and the other items still work", async () => {
  const user = userEvent.setup();
  const { button, attach } = setup("Loading workflows...");
  // The live region is there, empty, before the menu opens, so its text on opening is a change it reads out
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  await user.click(button);

  const group = screen.getByRole("group", { name: "Use a workflow" });
  expect(within(group).getByRole("menuitem", { name: "Loading workflows..." })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  expect(screen.getByRole("status")).toHaveTextContent("Loading workflows...");
  // The keys skip the status: Down wraps back to Attach files
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("menuitem", { name: "Attach files" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(attach).toHaveBeenCalledTimes(1);
});

test("a disabled item can't be picked, and a second press on the button closes the menu", async () => {
  const user = userEvent.setup();
  const pick = vi.fn();
  render(
    <MenuButton
      ariaLabel="Add"
      icon={<Plus />}
      entries={[
        { label: "Attach files", onSelect: pick, disabled: true },
        { label: "Other", onSelect: vi.fn() },
      ]}
    />,
  );
  const button = screen.getByRole("button", { name: "Add" });
  await user.click(button);
  // The menu opens on the first enabled item
  expect(screen.getByRole("menuitem", { name: "Other" })).toHaveFocus();

  await user.click(screen.getByRole("menuitem", { name: "Attach files" }));
  expect(pick).not.toHaveBeenCalled();
  expect(screen.getByRole("menu")).toBeInTheDocument();

  await user.click(button);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(button).toHaveFocus();
});

test("a menu with no item takes focus itself, and the keys do nothing in it", async () => {
  const user = userEvent.setup();
  render(
    <MenuButton
      ariaLabel="Add"
      icon={<Plus />}
      entries={[{ kind: "group", label: "Use a workflow", status: "Loading workflows...", items: [] }]}
    />,
  );
  const button = screen.getByRole("button", { name: "Add" });
  button.focus();
  await user.keyboard("a");
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();

  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("menu")).toHaveFocus();
  await user.keyboard("{ArrowDown}{Home}{End}");
  expect(screen.getByRole("menu")).toHaveFocus();
  await user.keyboard("{Escape}");
  await user.keyboard("{ArrowUp}");
  expect(screen.getByRole("menu")).toHaveFocus();
  await user.click(document.body);
  await user.click(button);
  expect(screen.getByRole("menu")).toHaveFocus();
});

test("when the item in focus turns disabled, the keys go on from the first or last enabled one", async () => {
  const user = userEvent.setup();
  const entries = (betaDisabled: boolean): MenuEntry[] => [
    { label: "Alpha", onSelect: vi.fn() },
    { label: "Beta", onSelect: vi.fn(), disabled: betaDisabled },
    { label: "Gamma", onSelect: vi.fn() },
  ];
  const { rerender } = render(<MenuButton ariaLabel="Add" icon={<Plus />} entries={entries(false)} />);
  await user.click(screen.getByRole("button", { name: "Add" }));
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("menuitem", { name: "Beta" })).toHaveFocus();

  rerender(<MenuButton ariaLabel="Add" icon={<Plus />} entries={entries(true)} />);
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("menuitem", { name: "Alpha" })).toHaveFocus();

  rerender(<MenuButton ariaLabel="Add" icon={<Plus />} entries={entries(false)} />);
  await user.keyboard("{ArrowDown}");
  rerender(<MenuButton ariaLabel="Add" icon={<Plus />} entries={entries(true)} />);
  await user.keyboard("{ArrowUp}");
  expect(screen.getByRole("menuitem", { name: "Gamma" })).toHaveFocus();
});

test("the menu opens above the button and to its left when there's no room below or to the right", async () => {
  const user = userEvent.setup();
  const rect = (top: number, left: number, height: number, width: number) =>
    ({ top, left, bottom: top + height, right: left + width, height, width, x: left, y: top }) as DOMRect;
  const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    // The menu is 300 by 300; the button sits near the bottom right of the 1024 by 768 window
    return this.getAttribute("role") === "menu" ? rect(0, 0, 300, 300) : rect(700, 900, 40, 40);
  });
  try {
    setup();
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("menu")).toHaveClass("bottom-full", "right-0");
  } finally {
    spy.mockRestore();
  }
});

test("with room below and to the right, the menu opens below the button, at its left edge", async () => {
  const user = userEvent.setup();
  setup();
  await user.click(screen.getByRole("button", { name: "Add" }));
  expect(screen.getByRole("menu")).toHaveClass("top-full", "left-0");
});
