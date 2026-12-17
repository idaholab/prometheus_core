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
