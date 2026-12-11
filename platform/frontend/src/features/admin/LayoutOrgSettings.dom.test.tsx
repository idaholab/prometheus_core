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

/* The Org settings layout on its own. PageOrgSettings.dom.test.tsx covers the
 * page: the tabs, the URL and who sees what. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

vi.mock("./AdminUsers", () => ({ AdminUsers: () => <p>Users panel</p> }));
vi.mock("./AdminSigningKeys", () => ({ AdminSigningKeys: () => <p>Signing keys panel</p> }));

const { LayoutOrgSettings } = await import("./LayoutOrgSettings.tsx");

// Behavior: asked for a PLATFORM tab while the PLATFORM group is hidden, the
// layout never shows that tab's panel; it falls back to Members & roles.
test("never shows a PLATFORM panel while the PLATFORM tabs are hidden", () => {
  render(<LayoutOrgSettings tab="signing-keys" showPlatform={false} onTabChange={() => {}} />);

  expect(screen.queryByText("Signing keys panel")).not.toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Members & roles" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tabpanel", { name: "Members & roles" })).toHaveTextContent("Users panel");
});

// Behavior: a "Not built yet" panel has nothing to focus, so Tab from the tab
// row lands on the panel itself. A built panel leaves focus to its contents.
test("a Not built yet panel takes focus, a built one doesn't", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<LayoutOrgSettings tab="groups" showPlatform onTabChange={() => {}} />);

  await user.tab();
  expect(screen.getByRole("tab", { name: "Groups" })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("tabpanel", { name: "Groups" })).toHaveFocus();
  expect(screen.getByRole("tabpanel", { name: "Groups" })).toHaveTextContent("Not built yet");

  rerender(<LayoutOrgSettings tab="members" showPlatform onTabChange={() => {}} />);
  expect(screen.getByRole("tabpanel", { name: "Members & roles" })).not.toHaveAttribute("tabindex");
});
