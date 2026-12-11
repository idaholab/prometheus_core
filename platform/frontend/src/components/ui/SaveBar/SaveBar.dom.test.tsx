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

/* SaveBar as a user meets it: when it shows, what it says, what its buttons
 * do in each state, and what screen readers hear. How it looks and where it
 * sits are in SaveBar.browser.test.tsx. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { SaveBar } from "./SaveBar.tsx";

const noop = () => {};

// Behavior: with nothing changed there's no bar and no buttons, and the
// status region is empty, so nothing is announced.
test("shows nothing while there are no unsaved changes", () => {
  render(<SaveBar changedFields={[]} onDiscard={noop} onSave={noop} />);

  expect(screen.queryByTestId("save-bar")).not.toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

// Behavior: after a change, the bar names what changed and offers Discard
// changes then Save, in that order, and the status region announces it.
test("names the changed fields and offers Discard changes then Save", () => {
  render(<SaveBar changedFields={["Org name", "Org logo"]} onDiscard={noop} onSave={noop} />);

  expect(screen.getByText("Unsaved changes · Org name, Org logo")).toBeInTheDocument();
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "Discard changes",
    "Save",
  ]);
  expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
});

// Behavior: Discard changes and Save call their handlers.
test("Discard changes and Save call their handlers", async () => {
  const user = userEvent.setup();
  const onDiscard = vi.fn();
  const onSave = vi.fn();
  render(<SaveBar changedFields={["Org logo"]} onDiscard={onDiscard} onSave={onSave} />);

  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(onDiscard).toHaveBeenCalledOnce();
  expect(onSave).toHaveBeenCalledOnce();
});

// Behavior: while saving, Save reads "Saving…" and is busy, Discard changes
// can't be pressed, so the save can't be started twice or undone halfway.
test("while saving, Save is busy and Discard changes is disabled", () => {
  render(<SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} status="saving" />);

  const save = screen.getByRole("button", { name: "Saving…" });
  expect(save).toBeDisabled();
  expect(save).toHaveAttribute("aria-busy", "true");
  expect(screen.getByRole("button", { name: "Discard changes" })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("Saving changes");
});

// Behavior: a failed save keeps the bar, says the changes are still there and
// offers Try again, which saves again; the failure is announced.
test("a failed save keeps the changes and Try again saves again", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn();
  render(<SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={onSave} status="failed" />);

  expect(screen.getByRole("status")).toHaveTextContent("Couldn't save. Your changes are still here.");
  expect(screen.getByRole("button", { name: "Discard changes" })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "Try again" }));

  expect(onSave).toHaveBeenCalledOnce();
});
