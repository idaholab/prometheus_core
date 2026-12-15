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

/* Login's "Sign in with ..." buttons: one per provider the backend lists, each a
 * full-page navigation to that provider's login route (a server redirect, not a
 * fetch). The real loginUrl builds the route, so a wrong path or a missing
 * encodeURIComponent fails here. */
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, expect, test, vi } from "vitest";

const api = vi.hoisted(() => ({
  listAuthProviders: vi.fn(),
  login: vi.fn(),
  me: vi.fn(),
}));
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  api,
}));

const { Login } = await import("./Login");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("a provider button navigates the page to that provider's login route", async () => {
  const user = userEvent.setup();
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  api.listAuthProviders.mockResolvedValue([{ provider_id: "entra id", display_name: "Entra ID" }]);

  render(<Login onSuccess={vi.fn()} />);
  await user.click(await screen.findByRole("button", { name: "Sign in with Entra ID" }));

  expect(assign).toHaveBeenCalledExactlyOnceWith("/api/auth/login/entra%20id");
});

// StrictMode mounts, unmounts and mounts again in dev. The first request is
// cancelled in the effect's cleanup, so only one reaches the backend. The stub
// answers after a tick and rejects once aborted, as fetch does, so the
// cancelled request's rejection runs and changes nothing.
test("StrictMode's second mount cancels the first provider request", async () => {
  api.listAuthProviders.mockImplementation(
    (signal: AbortSignal) =>
      new Promise((resolve, reject) =>
        setTimeout(() =>
          signal.aborted
            ? reject(new DOMException("Aborted", "AbortError"))
            : resolve([{ provider_id: "entra", display_name: "Entra ID" }]),
        ),
      ),
  );

  render(
    <StrictMode>
      <Login onSuccess={vi.fn()} />
    </StrictMode>,
  );

  expect(await screen.findByRole("button", { name: "Sign in with Entra ID" })).toBeInTheDocument();
  const signals = api.listAuthProviders.mock.calls.map(([signal]) => signal as AbortSignal);
  expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
});

// Best-effort: a failed request shows no provider buttons, and the password
// form still works.
test("a failed provider request leaves just the password form", async () => {
  let failed!: () => void;
  const handled = new Promise<void>((resolve) => (failed = resolve));
  api.listAuthProviders.mockImplementation(() => {
    const request = Promise.reject(new Error("Network down"));
    // Settles after Login's .catch has run
    request.catch(() => setTimeout(failed));
    return request;
  });

  render(<Login onSuccess={vi.fn()} />);
  await act(() => handled);

  expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: /^Sign in with/ })).not.toBeInTheDocument();
});
