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

  expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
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

// Behavior: a keyboard user who presses Save keeps their place. While saving,
// focus waits on the bar rather than falling to the top of the page, and when
// the save fails it lands on Try again.
test("pressing Save keeps focus in the bar, and a failed save puts it on Try again", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} />);
  await user.click(screen.getByRole("button", { name: "Save" }));

  rerender(<SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} status="saving" />);
  expect(screen.getByRole("region", { name: "Save changes" })).toHaveFocus();

  rerender(<SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} status="failed" />);
  expect(screen.getByRole("button", { name: "Try again" })).toHaveFocus();
});

// Behavior: if focus had already fallen to the page when the save fails, it
// goes to Try again too.
test("a failed save puts focus that was lost to the page on Try again", () => {
  const { rerender } = render(
    <SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} status="saving" />,
  );
  expect(document.body).toHaveFocus();

  rerender(<SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} status="failed" />);
  expect(screen.getByRole("button", { name: "Try again" })).toHaveFocus();
});

// Behavior: focus the user moved elsewhere while saving, such as back to a
// field, stays there when the save fails.
test("a failed save leaves focus the user moved out of the bar where it is", async () => {
  const user = userEvent.setup();
  const page = (status: "saving" | "failed") => (
    <>
      <input aria-label="Org name" />
      <SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} status={status} />
    </>
  );
  const { rerender } = render(page("saving"));
  await user.click(screen.getByRole("textbox", { name: "Org name" }));

  rerender(page("failed"));
  expect(screen.getByRole("textbox", { name: "Org name" })).toHaveFocus();
});

// Behavior: a bar that's already showing a failure when it appears doesn't
// take focus. Only a save that just failed moves it.
test("a bar that appears already failed leaves focus alone", () => {
  render(<SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} status="failed" />);

  expect(document.body).toHaveFocus();
});
