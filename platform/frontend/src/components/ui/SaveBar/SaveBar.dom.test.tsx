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
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { SAVED_DURATION_MS, SaveBar, SETTLE_TIMEOUT_MS } from "./SaveBar.tsx";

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

// A save that went through: the page clears changedFields after `saving`
// Laid out like LayoutApp: the page title is in the header, outside <main>,
// and <main> also holds the Home pane, hidden, which can have its own h1 (a
// chat reply's Markdown heading).
const savedPage = (changedFields: string[], status: "idle" | "saving", field = true) => (
  <>
    <header>
      <h1>Branding &amp; customization</h1>
    </header>
    <main>
      <div hidden>
        <h1>A heading in a chat reply</h1>
      </div>
      {field && <input aria-label="Org name" />}
      <SaveBar changedFields={changedFields} onDiscard={noop} onSave={noop} status={status} />
    </main>
  </>
);

/** Edits Org name, presses Save, and has the save go through. */
function saveFromField() {
  const { rerender } = render(savedPage(["Org name"], "idle"));
  screen.getByRole("textbox", { name: "Org name" }).focus();
  screen.getByRole("button", { name: "Save" }).focus();
  rerender(savedPage(["Org name"], "saving"));
  rerender(savedPage([], "idle"));
  return rerender;
}

// Behavior: a save that went through keeps the bar for a moment saying
// "Changes saved", with no buttons to press twice, and announces it. Then the
// bar hides and focus goes back to the field the user was in before Save.
test("a save that goes through says Changes saved, then hides and returns focus", () => {
  vi.useFakeTimers();
  try {
    saveFromField();

    const bar = screen.getByRole("region", { name: "Save changes" });
    expect(bar).toHaveTextContent("Changes saved");
    expect(bar).toHaveFocus();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Changes saved");

    act(() => vi.advanceTimersByTime(SAVED_DURATION_MS));
    expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.getByRole("textbox", { name: "Org name" })).toHaveFocus();
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: a save that doesn't wait (the page clears the fields right in
// onSave, with no status) also says "Changes saved" and returns focus, rather
// than vanishing like a discard with focus in it.
test("a save that clears the fields at once says Changes saved, then returns focus", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    function Page() {
      const [changed, setChanged] = useState(["Org name"]);
      return (
        <>
          <input aria-label="Org name" />
          <SaveBar changedFields={changed} onDiscard={noop} onSave={() => setChanged([])} />
        </>
      );
    }
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<Page />);
    await user.click(screen.getByRole("textbox", { name: "Org name" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByRole("region", { name: "Save changes" })).toHaveTextContent("Changes saved");
    expect(screen.getByRole("status")).toHaveTextContent("Changes saved");

    act(() => vi.advanceTimersByTime(SAVED_DURATION_MS));
    expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Org name" })).toHaveFocus();
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: a Save the page turns away (the fields stay) followed by a
// Discard changes is still a discard: no "Changes saved".
test("a Save that changes nothing, then Discard changes, doesn't say Changes saved", async () => {
  const user = userEvent.setup();
  function Page() {
    const [changed, setChanged] = useState(["Org name"]);
    return <SaveBar changedFields={changed} onDiscard={() => setChanged([])} onSave={noop} />;
  }
  render(<Page />);
  await user.click(screen.getByRole("button", { name: "Save" }));
  await user.click(screen.getByRole("button", { name: "Discard changes" }));

  expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

// Behavior: if the field that had focus is gone by the time the bar hides,
// focus goes to the page title in the header instead of the top of the page,
// skipping an h1 in the hidden Home pane.
test("after a save, focus goes to the page heading if the field is gone", () => {
  vi.useFakeTimers();
  try {
    const rerender = saveFromField();
    rerender(savedPage([], "idle", false));

    act(() => vi.advanceTimersByTime(SAVED_DURATION_MS));
    const title = screen.getByRole("heading", { name: "Branding & customization" });
    expect(title).toHaveFocus();
    // Once focus moves on, the title is put back as it was, so it doesn't
    // stay focusable on click
    act(() => title.blur());
    expect(title).not.toHaveAttribute("tabindex");
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: with no field to go back to and no heading, the bar still hides.
test("after a save with nowhere to return focus, the bar still hides", () => {
  vi.useFakeTimers();
  try {
    const { rerender } = render(
      <SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} status="saving" />,
    );
    rerender(<SaveBar changedFields={[]} onDiscard={noop} onSave={noop} />);
    expect(screen.getByRole("region", { name: "Save changes" })).toHaveTextContent("Changes saved");

    act(() => vi.advanceTimersByTime(SAVED_DURATION_MS));
    expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: focus the user moved elsewhere during "Changes saved" stays there.
test("after a save, focus the user moved elsewhere stays there", () => {
  vi.useFakeTimers();
  try {
    saveFromField();
    const title = screen.getByRole("heading", { name: "Branding & customization" });
    title.setAttribute("tabindex", "-1");
    title.focus();

    act(() => vi.advanceTimersByTime(SAVED_DURATION_MS));
    expect(title).toHaveFocus();
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: a new change during "Changes saved" brings the bar's buttons back.
test("a change during Changes saved shows the unsaved bar again", () => {
  vi.useFakeTimers();
  try {
    const rerender = saveFromField();
    rerender(savedPage(["Org logo"], "idle"));

    expect(screen.getByText("Unsaved changes · Org logo")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: Discard changes clears the changes without a save, so the bar
// hides at once and doesn't say "Changes saved".
test("discarding the changes hides the bar without saying Changes saved", () => {
  const { rerender } = render(<SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} />);
  rerender(<SaveBar changedFields={[]} onDiscard={noop} onSave={noop} />);

  expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

// A page whose save call settles before its data refetches (RTK Query: the
// mutation's isLoading goes false first) renders `idle` with the old fields
// in between, then clears them.
const settlesFirst = (changedFields: string[], status: "idle" | "saving" | "failed") => (
  <>
    <input aria-label="Org name" />
    <SaveBar changedFields={changedFields} onDiscard={noop} onSave={noop} status={status} />
  </>
);

// Behavior: between the save call settling and the fields clearing, the bar
// stays busy (no Save to press again, no "Unsaved changes" announced), and
// once they clear it says "Changes saved" as usual.
test("a save that settles before the fields clear stays busy, then says Changes saved", () => {
  vi.useFakeTimers();
  try {
    const { rerender } = render(settlesFirst(["Org name"], "idle"));
    screen.getByRole("button", { name: "Save" }).focus();
    rerender(settlesFirst(["Org name"], "saving"));
    rerender(settlesFirst(["Org name"], "idle"));

    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard changes" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Saving changes");
    expect(screen.getByRole("region", { name: "Save changes" })).toHaveFocus();

    rerender(settlesFirst([], "idle"));
    expect(screen.getByRole("region", { name: "Save changes" })).toHaveTextContent("Changes saved");
    expect(screen.getByRole("status")).toHaveTextContent("Changes saved");
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: a save that reports idle but whose fields never clear (the
// refetch failed, or the server stored a different value) doesn't leave the
// bar busy: after SETTLE_TIMEOUT_MS Save and Discard changes come back, and
// it doesn't claim the changes were saved.
test("a save whose fields never clear gives Save back after a short wait", () => {
  vi.useFakeTimers();
  try {
    const { rerender } = render(settlesFirst(["Org name"], "idle"));
    rerender(settlesFirst(["Org name"], "saving"));
    rerender(settlesFirst(["Org name"], "idle"));

    act(() => vi.advanceTimersByTime(SETTLE_TIMEOUT_MS - 1));
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();

    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Discard changes" })).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
    expect(screen.queryByText("Changes saved")).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: a save whose fields clear after SETTLE_TIMEOUT_MS still went
// through. Save comes back during the wait, but once the fields clear the
// bar says "Changes saved" and then hands focus back, rather than vanishing
// with focus in it.
test("a save whose fields clear after the wait still says Changes saved and returns focus", () => {
  vi.useFakeTimers();
  try {
    const { rerender } = render(settlesFirst(["Org name"], "idle"));
    screen.getByRole("textbox", { name: "Org name" }).focus();
    screen.getByRole("button", { name: "Save" }).focus();
    rerender(settlesFirst(["Org name"], "saving"));
    rerender(settlesFirst(["Org name"], "idle"));

    act(() => vi.advanceTimersByTime(SETTLE_TIMEOUT_MS));
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();

    rerender(settlesFirst([], "idle"));
    expect(screen.getByRole("region", { name: "Save changes" })).toHaveTextContent("Changes saved");
    expect(screen.getByRole("status")).toHaveTextContent("Changes saved");

    act(() => vi.advanceTimersByTime(SAVED_DURATION_MS));
    expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Org name" })).toHaveFocus();
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: after the wait, Discard changes still isn't a save, so the bar
// hides without saying "Changes saved".
test("discarding after the wait doesn't say Changes saved", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const page = (fields: string[], status: "idle" | "saving", onDiscard = noop) => (
      <SaveBar changedFields={fields} onDiscard={onDiscard} onSave={noop} status={status} />
    );
    const { rerender } = render(page(["Org name"], "saving"));
    rerender(page(["Org name"], "idle"));
    act(() => vi.advanceTimersByTime(SETTLE_TIMEOUT_MS));

    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    rerender(page([], "idle"));
    expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: an edit after the wait is a new change too, so fields that
// clear later (a discard from elsewhere) don't say "Changes saved".
test("an edit after the wait ends the save", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { rerender } = render(settlesFirst(["Org name"], "saving"));
    rerender(settlesFirst(["Org name"], "idle"));
    act(() => vi.advanceTimersByTime(SETTLE_TIMEOUT_MS));
    await user.type(screen.getByRole("textbox", { name: "Org name" }), "x");

    rerender(settlesFirst([], "idle"));
    expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: after the wait, a page button that puts a field back to its
// saved value ("Use the org logo", say) fires no input event, but it's still
// a change, so the fields clearing then isn't reported as a save.
test("a button that puts a field back after the wait doesn't say Changes saved", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const page = (fields: string[], status: "idle" | "saving") => (
      <>
        <button type="button">Use the org logo</button>
        <SaveBar changedFields={fields} onDiscard={noop} onSave={noop} status={status} />
      </>
    );
    const { rerender } = render(page(["Project logo"], "saving"));
    rerender(page(["Project logo"], "idle"));
    act(() => vi.advanceTimersByTime(SETTLE_TIMEOUT_MS));

    await user.click(screen.getByRole("button", { name: "Use the org logo" }));
    rerender(page([], "idle"));
    expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: a file dropped on the page after the wait (on a FileDrop zone,
// which fires no input event) is a change too. user-event can't drop files,
// so this one uses fireEvent.
test("a file dropped after the wait ends the save", () => {
  vi.useFakeTimers();
  try {
    const { rerender } = render(settlesFirst(["Org logo"], "saving"));
    rerender(settlesFirst(["Org logo"], "idle"));
    act(() => vi.advanceTimersByTime(SETTLE_TIMEOUT_MS));
    fireEvent.drop(screen.getByRole("textbox", { name: "Org name" }));

    rerender(settlesFirst([], "idle"));
    expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: a click that isn't on a control (on the page background, say)
// isn't a change, so a save whose fields then clear still says Changes saved.
test("a click on no control after the wait keeps the save", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const page = (fields: string[], status: "idle" | "saving") => (
      <>
        <p>Some page text</p>
        <SaveBar changedFields={fields} onDiscard={noop} onSave={noop} status={status} />
      </>
    );
    const { rerender } = render(page(["Org name"], "saving"));
    rerender(page(["Org name"], "idle"));
    act(() => vi.advanceTimersByTime(SETTLE_TIMEOUT_MS));

    await user.click(screen.getByText("Some page text"));
    rerender(page([], "idle"));
    expect(screen.getByRole("region", { name: "Save changes" })).toHaveTextContent("Changes saved");
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: a click that only focuses a field, or follows a link, changes
// nothing, so a save whose fields then clear still says Changes saved.
test("a click on a field or a link after the wait keeps the save", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const page = (fields: string[], status: "idle" | "saving") => (
      <>
        <label>
          Org name <input />
        </label>
        <a href="#logo">Logo</a>
        <SaveBar changedFields={fields} onDiscard={noop} onSave={noop} status={status} />
      </>
    );
    const { rerender } = render(page(["Org name"], "saving"));
    rerender(page(["Org name"], "idle"));
    act(() => vi.advanceTimersByTime(SETTLE_TIMEOUT_MS));

    await user.click(screen.getByRole("textbox", { name: "Org name" }));
    await user.click(screen.getByText("Org name"));
    await user.click(screen.getByRole("link", { name: "Logo" }));
    rerender(page([], "idle"));
    expect(screen.getByRole("region", { name: "Save changes" })).toHaveTextContent("Changes saved");
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: a click sent to the document itself (no element under it, as some
// scripts and assistive tools do) isn't a change either, so the save still
// says Changes saved.
test("a click on the document after the wait keeps the save", () => {
  vi.useFakeTimers();
  try {
    const { rerender } = render(settlesFirst(["Org name"], "saving"));
    rerender(settlesFirst(["Org name"], "idle"));
    act(() => vi.advanceTimersByTime(SETTLE_TIMEOUT_MS));
    fireEvent.click(document);

    rerender(settlesFirst([], "idle"));
    expect(screen.getByRole("region", { name: "Save changes" })).toHaveTextContent("Changes saved");
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: an edit while waiting for the fields to clear is a new change,
// so Save comes back and the bar doesn't later claim it was saved.
test("an edit while the save settles brings Save back", async () => {
  const user = userEvent.setup();
  const { rerender } = render(settlesFirst(["Org name"], "saving"));
  rerender(settlesFirst(["Org name"], "idle"));
  await user.type(screen.getByRole("textbox", { name: "Org name" }), "x");

  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
});

// Behavior: a different set of changed fields while the save settles is a
// new change too.
test("other changed fields while the save settles bring Save back", () => {
  const { rerender } = render(settlesFirst(["Org name"], "saving"));
  rerender(settlesFirst(["Org name"], "idle"));
  rerender(settlesFirst(["Org name", "Org logo"], "idle"));

  expect(screen.getByText("Unsaved changes · Org name, Org logo")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});

// Behavior: a save that fails ends it, and later clearing the fields (a
// discard) hides the bar without saying "Changes saved".
test("a failed save ends it, so a later discard doesn't say Changes saved", () => {
  const { rerender } = render(settlesFirst(["Org name"], "saving"));
  rerender(settlesFirst(["Org name"], "failed"));
  rerender(settlesFirst(["Org name"], "idle"));
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();

  rerender(settlesFirst([], "idle"));
  expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
});

// Behavior: a Save the page turned away says why, in place of the changed
// fields, and the reason is announced. A failed save's message wins over it.
test("a turned-away Save says why and announces it", () => {
  const { rerender } = render(
    <SaveBar
      changedFields={["Theme (dark colors)"]}
      onDiscard={noop}
      onSave={noop}
      problem="Fix the Theme colors to save."
    />,
  );
  const bar = screen.getByRole("region", { name: "Save changes" });
  expect(bar).toHaveTextContent("Fix the Theme colors to save.");
  expect(bar).not.toHaveTextContent("Unsaved changes");
  expect(screen.getByRole("status")).toHaveTextContent("Fix the Theme colors to save.");
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();

  rerender(
    <SaveBar
      changedFields={["Theme (dark colors)"]}
      onDiscard={noop}
      onSave={noop}
      problem="Fix the Theme colors to save."
      status="failed"
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("Couldn't save. Your changes are still here.");
  expect(screen.getByRole("region", { name: "Save changes" })).not.toHaveTextContent("Fix the Theme colors");
});

// Behavior: a save that went through says "Changes saved" even if the page
// still passes a problem, since there's nothing left to fix.
test("Changes saved wins over a problem", () => {
  const { rerender } = render(
    <SaveBar changedFields={["Org logo"]} onDiscard={noop} onSave={noop} status="saving" />,
  );
  rerender(<SaveBar changedFields={[]} onDiscard={noop} onSave={noop} problem="Fix the Org name to save." />);

  expect(screen.getByRole("region", { name: "Save changes" })).toHaveTextContent("Changes saved");
  expect(screen.getByRole("status")).toHaveTextContent("Changes saved");
});

// Behavior: a save still in flight after the call settles shows Saving…, not
// a problem the page passes meanwhile.
test("a save in flight wins over a problem", () => {
  const { rerender } = render(
    <SaveBar changedFields={["Org name"]} onDiscard={noop} onSave={noop} status="saving" />,
  );
  rerender(
    <SaveBar
      changedFields={["Org name"]}
      onDiscard={noop}
      onSave={noop}
      problem="Fix the Org name to save."
    />,
  );

  expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("Saving changes");
  expect(screen.getByRole("region", { name: "Save changes" })).not.toHaveTextContent("Fix the Org name");
});
