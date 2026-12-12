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

/* useLeaveGuard asks before leaving only while it's told to. SaveBar's
 * useUnsavedChangesGuard.dom.test.tsx covers the guard in depth. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { useLeaveGuard } from "./useLeaveGuard";

afterEach(() => vi.restoreAllMocks());

function Page({ when }: { when: boolean }) {
  useLeaveGuard(when);
  return <Link to="/next">Next</Link>;
}

function renderPage(when: boolean) {
  const router = createMemoryRouter(
    [
      { path: "/", element: <Page when={when} /> },
      { path: "/next", element: <p>Next page</p> },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

const unloadHeld = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

// Behavior: while `when` is true, a link asks first and staying stays, and a
// reload is held.
test("asks before leaving while when is true", async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const router = renderPage(true);

  expect(unloadHeld()).toBe(true);
  await user.click(screen.getByRole("link", { name: "Next" }));
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(router.state.location.pathname).toBe("/");
});

// Behavior: while `when` is false, leaving doesn't ask.
test("doesn't ask while when is false", async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm");
  renderPage(false);

  expect(unloadHeld()).toBe(false);
  await user.click(screen.getByRole("link", { name: "Next" }));
  expect(await screen.findByText("Next page")).toBeInTheDocument();
  expect(confirm).not.toHaveBeenCalled();
});
