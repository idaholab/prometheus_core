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
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
