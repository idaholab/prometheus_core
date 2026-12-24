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

/* The leave-page guard: leaving a page with unsaved changes asks first, both
 * for links inside the app and for a reload or closing the tab. */
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { confirmLeave, LEAVE_MESSAGE } from "./confirmLeave.ts";
import {
  LEAVE_WITHOUT_ASKING,
  type UnsavedChangesGuardOptions,
  useUnsavedChangesGuard,
} from "./useUnsavedChangesGuard.ts";

afterEach(() => vi.restoreAllMocks());

function Settings({ dirty, options }: { dirty: boolean; options?: UnsavedChangesGuardOptions }) {
  useUnsavedChangesGuard(dirty, options);
  return (
    <>
      <p>Settings</p>
      <Link to="/jobs">Jobs</Link>
      <Link to="#logo">Org logo</Link>
    </>
  );
}

function renderSettings(dirty: boolean, options?: UnsavedChangesGuardOptions) {
  const router = createMemoryRouter(
    [
      { path: "/settings", element: <Settings dirty={dirty} options={options} /> },
      { path: "/jobs", element: <p>Jobs page</p> },
    ],
    { initialEntries: ["/settings"] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

/** Fires beforeunload as a reload or tab close does; true if the page asked to stay. */
function unload() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

// Behavior: with nothing unsaved, links leave at once and a reload isn't held.
test("with nothing unsaved, leaving doesn't ask", async () => {
  const user = userEvent.setup();
  const confirm = vi.fn(() => Promise.resolve(false));
  const router = renderSettings(false, { confirm });

  expect(unload()).toBe(false);
  await user.click(screen.getByRole("link", { name: "Jobs" }));

  expect(await screen.findByText("Jobs page")).toBeInTheDocument();
  expect(confirm).not.toHaveBeenCalled();
  expect(router.state.location.pathname).toBe("/jobs");
});

// Behavior: with unsaved changes, a link to another page asks first, and
// answering "stay" keeps the user on the page with their changes.
test("with unsaved changes, staying keeps the user on the page", async () => {
  const user = userEvent.setup();
  const confirm = vi.fn(() => Promise.resolve(false));
  const router = renderSettings(true, { confirm, message: "Leave Branding?" });

  await user.click(screen.getByRole("link", { name: "Jobs" }));

  // The blocker goes back to unblocked once the answer is in
  await vi.waitFor(() =>
    expect([...router.state.blockers.values()].map((b) => b.state)).toEqual(["unblocked"]),
  );
  expect(confirm).toHaveBeenCalledExactlyOnceWith("Leave Branding?");
  expect(router.state.location.pathname).toBe("/settings");
  expect(screen.getByText("Settings")).toBeInTheDocument();
});

// Behavior: answering "leave" goes on to the page the user picked.
test("with unsaved changes, leaving goes on to the next page", async () => {
  const user = userEvent.setup();
  const confirm = vi.fn(() => Promise.resolve(true));
  const router = renderSettings(true, { confirm });

  await user.click(screen.getByRole("link", { name: "Jobs" }));

  expect(await screen.findByText("Jobs page")).toBeInTheDocument();
  expect(confirm).toHaveBeenCalledExactlyOnceWith(LEAVE_MESSAGE);
  expect(router.state.location.pathname).toBe("/jobs");
});

// Behavior: when the session ends (signing out, or the session expiring),
// going to Login doesn't ask, even with unsaved changes: the user can't stay
// on a page they're no longer signed in to.
test("a session ending goes to Login without asking", async () => {
  const confirm = vi.fn(() => Promise.resolve(false));
  const router = renderSettings(true, { confirm });

  await act(() => router.navigate("/jobs", { replace: true, state: LEAVE_WITHOUT_ASKING }));

  expect(await screen.findByText("Jobs page")).toBeInTheDocument();
  expect(confirm).not.toHaveBeenCalled();
});

// Behavior: if asking fails (the dialog breaks), the user stays on the page
// and links work again, rather than every navigation staying blocked.
test("a question that fails keeps the user on the page without leaving it blocked", async () => {
  const user = userEvent.setup();
  const confirm = vi.fn(() => Promise.reject(new Error("dialog unmounted")));
  const router = renderSettings(true, { confirm });

  await user.click(screen.getByRole("link", { name: "Jobs" }));

  await vi.waitFor(() =>
    expect([...router.state.blockers.values()].map((b) => b.state)).toEqual(["unblocked"]),
  );
  expect(router.state.location.pathname).toBe("/settings");
});

// Behavior: a question that throws before it returns a promise (as
// window.confirm can) also keeps the user on the page, unblocked.
test("a question that throws keeps the user on the page without leaving it blocked", async () => {
  const user = userEvent.setup();
  const confirm = vi.fn((): Promise<boolean> => {
    throw new Error("confirm is blocked");
  });
  const router = renderSettings(true, { confirm });

  await user.click(screen.getByRole("link", { name: "Jobs" }));

  await vi.waitFor(() =>
    expect([...router.state.blockers.values()].map((b) => b.state)).toEqual(["unblocked"]),
  );
  expect(router.state.location.pathname).toBe("/settings");
});

// Behavior: a jump within the page (an "On this page" link) isn't leaving it.
test("a jump within the page doesn't ask", async () => {
  const user = userEvent.setup();
  const confirm = vi.fn(() => Promise.resolve(false));
  const router = renderSettings(true, { confirm });

  await user.click(screen.getByRole("link", { name: "Org logo" }));

  await vi.waitFor(() => expect(router.state.location.hash).toBe("#logo"));
  expect(confirm).not.toHaveBeenCalled();
});

// Behavior: with unsaved changes, a reload or closing the tab gets the
// browser's prompt; once they're saved or discarded, it doesn't.
test("a reload asks only while there are unsaved changes", () => {
  const router = createMemoryRouter([{ path: "/", element: <Settings dirty /> }]);
  const { unmount } = render(<RouterProvider router={router} />);
  expect(unload()).toBe(true);

  unmount();
  expect(unload()).toBe(false);
});

// Behavior: by default the guard asks with the browser's confirm, which
// ConfirmDialog (PPLT-579) replaces later.
test("the default question uses the browser's confirm", async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  renderSettings(true);

  await user.click(screen.getByRole("link", { name: "Jobs" }));

  expect(await screen.findByText("Jobs page")).toBeInTheDocument();
  expect(confirm).toHaveBeenCalledExactlyOnceWith(LEAVE_MESSAGE);
});

test("confirmLeave resolves with the browser's answer", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(false);
  await act(async () => {
    await expect(confirmLeave("Leave?")).resolves.toBe(false);
  });
});
