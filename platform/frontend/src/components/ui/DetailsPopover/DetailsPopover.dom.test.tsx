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

/* DetailsPopover: a link that opens the full explanation in place, and the
 * ways it closes. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { DetailsPopover, type DetailsPopoverContent } from "./DetailsPopover.tsx";

const INFO: DetailsPopoverContent = {
  kind: "info",
  title: "Paused at step 2 · waiting on a review",
  body: "Mesh Quality Checker raised checkpoint CKP-8841.",
  rows: [
    { label: "Checkpoint", value: "CKP-8841" },
    { label: "Waiting", value: "4m" },
  ],
};

const ERROR: DetailsPopoverContent = {
  kind: "error",
  title: "Failed at step 2 of 3 · Load case solve",
  source: "ERROR · reported by FEA Solver v2.2",
  message: "Solver diverged at load step 14/20.",
  hint: "The full log is in the Live log tab.",
};

const link = (name: string) => screen.getByRole("button", { name });

// Behavior: the link says whether its popover is open; clicking it opens a
// dialog named by its title, with the body and label and value rows; clicking
// it again closes it.
test("the link opens and closes the popover", async () => {
  const user = userEvent.setup();
  render(<DetailsPopover label="Details" content={INFO} />);

  expect(link("Details")).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await user.click(link("Details"));
  const dialog = screen.getByRole("dialog", { name: "Paused at step 2 · waiting on a review" });
  expect(link("Details")).toHaveAttribute("aria-expanded", "true");
  expect(link("Details")).toHaveAttribute("aria-controls", dialog.id);
  expect(dialog).toHaveTextContent("Mesh Quality Checker raised checkpoint CKP-8841.");
  expect(within(dialog).getByRole("definition", { name: "Checkpoint" })).toHaveTextContent("CKP-8841");

  await user.click(link("Details"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

// Behavior: Escape closes the popover and puts focus back on the link, so a
// keyboard user isn't left nowhere; Escape with it closed does nothing.
test("Escape closes it and returns focus to the link", async () => {
  const user = userEvent.setup();
  render(<DetailsPopover label="Details" content={INFO} />);

  await user.keyboard("{Escape}");
  await user.click(link("Details"));
  screen.getByRole("dialog").focus();
  await user.keyboard("{Escape}");

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(link("Details")).toHaveFocus();

  // Escape on the link with the popover closed, or any other key with it
  // open, leaves things as they are.
  await user.keyboard("{Escape}");
  expect(link("Details")).toHaveFocus();
  await user.click(link("Details"));
  await user.keyboard("a");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

// Behavior: a click outside closes it; a click inside doesn't.
test("a click outside closes it, inside doesn't", async () => {
  const user = userEvent.setup();
  render(
    <>
      <DetailsPopover label="View error" content={ERROR} />
      <p>Elsewhere</p>
    </>,
  );

  await user.click(link("View error"));
  await user.click(screen.getByText("Solver diverged at load step 14/20."));
  expect(screen.getByRole("dialog")).toBeInTheDocument();

  await user.click(screen.getByText("Elsewhere"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

// Behavior: the error kind shows who reported it, the message and the hint;
// without a hint, or an info popover without rows, those parts don't show.
test("each kind shows its own parts", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<DetailsPopover label="View error" content={ERROR} />);

  await user.click(link("View error"));
  expect(screen.getByRole("dialog")).toHaveTextContent("ERROR · reported by FEA Solver v2.2");
  expect(screen.getByText("Solver diverged at load step 14/20.").tagName).toBe("PRE");
  expect(screen.getByText("The full log is in the Live log tab.")).toBeInTheDocument();

  rerender(<DetailsPopover label="View error" content={{ ...ERROR, hint: undefined }} />);
  expect(screen.queryByText("The full log is in the Live log tab.")).not.toBeInTheDocument();

  rerender(<DetailsPopover label="View error" content={{ ...INFO, rows: undefined }} />);
  expect(screen.getByRole("dialog").querySelector("dl")).toBeNull();
});
