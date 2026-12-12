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

/* Org settings (Figma F′.4): the tab row, which tab is showing, and that the
 * tab lives in the URL. The existing admin screens are stand-ins here; their
 * own tests cover them. */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import type { User } from "@/lib/api/types";

vi.mock("@/features/admin/AdminUsers", () => ({ AdminUsers: () => <p>Users panel</p> }));
vi.mock("@/features/admin/AdminSigningKeys", () => ({ AdminSigningKeys: () => <p>Signing keys panel</p> }));
vi.mock("@/features/admin/AdminOidcProviders", () => ({
  AdminOidcProviders: () => <p>Identity providers panel</p>,
}));

const { setCurrentUser } = await import("@/features/auth");
const { PageOrgSettings } = await import("./PageOrgSettings.tsx");

const ADMIN: User = { identifier: "someone", role: "admin", provider: "local" };
const USER: User = { ...ADMIN, role: "user" };

function open(url: string) {
  const router = createMemoryRouter([{ path: "/org-settings/:tab?", element: <PageOrgSettings /> }], {
    initialEntries: [url],
  });
  render(<RouterProvider router={router} />);
  return router;
}

const tab = (name: string) => screen.getByRole("tab", { name });
const panel = () => screen.getByRole("tabpanel");

beforeEach(() => setCurrentUser(ADMIN));

// Behavior: a platform admin sees the org's tabs, then the PLATFORM group, in
// the order F′.4 shows, and the page opens on Members & roles with the users list.
test("shows the org tabs, then the PLATFORM tabs, and opens on Members & roles", async () => {
  const router = open("/org-settings");

  // The bare path goes to the default tab's own URL, replacing the entry
  expect(await screen.findByRole("tablist", { name: "Org settings" })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/org-settings/members");
  expect(router.state.historyAction).toBe("REPLACE");

  const tabs = within(screen.getByRole("tablist", { name: "Org settings" })).getAllByRole("tab");
  expect(tabs.map((t) => t.textContent)).toEqual([
    "Members & roles",
    "Groups",
    "Agents & policies",
    "Branding & customization",
    "Identity providers",
    "Signing keys",
    "Email (SMTP)",
  ]);
  expect(tab("Members & roles")).toHaveAttribute("aria-selected", "true");
  expect(panel()).toHaveTextContent("Users panel");
  // The PLATFORM label is drawn, and the platform tabs are described by it
  expect(screen.getByText("Platform")).toBeInTheDocument();
  expect(tab("Signing keys")).toHaveAccessibleDescription("Platform");
  expect(tab("Groups")).not.toHaveAccessibleDescription();
});

// Behavior: someone who isn't a platform admin never sees the PLATFORM group,
// and a link to one of its tabs opens Members & roles instead.
test("hides the PLATFORM tabs from anyone but a platform admin", async () => {
  setCurrentUser(USER);
  const router = open("/org-settings/signing-keys");

  expect(await screen.findByRole("tablist", { name: "Org settings" })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/org-settings/members");

  expect(screen.queryByRole("tab", { name: "Signing keys" })).not.toBeInTheDocument();
  expect(screen.queryByRole("tab", { name: "Identity providers" })).not.toBeInTheDocument();
  expect(screen.queryByRole("tab", { name: "Email (SMTP)" })).not.toBeInTheDocument();
  expect(screen.queryByText("Platform")).not.toBeInTheDocument();
  expect(tab("Members & roles")).toHaveAttribute("aria-selected", "true");
  expect(panel()).toHaveTextContent("Users panel");
});

// Behavior: signing out (or the session ending) on a PLATFORM tab doesn't
// redirect to Members & roles, which would override the navigation to Login
// and send the user back to the wrong tab after signing in again.
test("signing out on a PLATFORM tab leaves the URL for Login to replace", async () => {
  const router = open("/org-settings/signing-keys");
  expect(await screen.findByRole("tab", { name: "Signing keys" })).toHaveAttribute("aria-selected", "true");

  act(() => setCurrentUser(null));

  expect(router.state.location.pathname).toBe("/org-settings/signing-keys");
  expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
});

// Behavior: choosing a tab puts it in the URL, so a reload or a shared link
// opens the same tab. Switching replaces the history entry, so Back leaves
// the page instead of stepping through the tabs.
test("keeps the selected tab in the URL", async () => {
  const user = userEvent.setup();
  const router = open("/org-settings/members");

  await user.click(tab("Signing keys"));
  expect(router.state.location.pathname).toBe("/org-settings/signing-keys");
  expect(router.state.historyAction).toBe("REPLACE");
  expect(panel()).toHaveTextContent("Signing keys panel");

  await user.click(tab("Identity providers"));
  expect(router.state.location.pathname).toBe("/org-settings/identity-providers");
  expect(panel()).toHaveTextContent("Identity providers panel");

  await user.click(tab("Members & roles"));
  expect(router.state.location.pathname).toBe("/org-settings/members");
  expect(panel()).toHaveTextContent("Users panel");
});

// Behavior: a link to a tab opens it, and one to a tab that doesn't exist
// opens Members & roles.
test.each([
  ["identity-providers", "Identity providers", "/org-settings/identity-providers"],
  ["branding", "Branding & customization", "/org-settings/branding"],
  ["no-such-tab", "Members & roles", "/org-settings/members"],
])("opens the tab a link names (/org-settings/%s)", async (slug, name, landsOn) => {
  const router = open(`/org-settings/${slug}`);
  expect(await screen.findByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
  expect(panel()).toHaveAccessibleName(name);
  expect(router.state.location.pathname).toBe(landsOn);
});

// Behavior: a tab without a screen yet says so, rather than showing nothing.
test.each(["Groups", "Agents & policies", "Email (SMTP)"])("%s says it isn't built yet", async (name) => {
  const user = userEvent.setup();
  open("/org-settings/members");

  await user.click(tab(name));

  expect(within(panel()).getByText("Not built yet")).toBeInTheDocument();
  expect(within(panel()).getByText(/This tab doesn't have a screen yet\./)).toBeInTheDocument();
});

// Behavior: Branding & customization shows its three cards (Figma F′.4) with
// placeholder content, and an edit shows the save bar. The edit lives in the
// tab, so switching to another tab with it unsaved asks first, and staying
// keeps the tab and the edit. OrgBrandingTab.dom.test.tsx covers the rest.
test("Branding & customization shows its cards, and switching tabs with an unsaved edit asks first", async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const router = open("/org-settings/members");

  await user.click(tab("Branding & customization"));

  for (const name of ["Org name", "Org logo", "Default theme"]) {
    expect(within(panel()).getByRole("region", { name })).toBeInTheDocument();
  }
  const name = within(panel()).getByRole("textbox", { name: "Name" });
  expect(name).toHaveValue("Demo Lab");

  await user.type(name, "!");
  expect(screen.getByRole("region", { name: "Save changes" })).toHaveTextContent(
    "Unsaved changes · Org name",
  );

  await user.click(tab("Groups"));
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(router.state.location.pathname).toBe("/org-settings/branding");
  expect(within(panel()).getByRole("textbox", { name: "Name" })).toHaveValue("Demo Lab!");
  confirm.mockRestore();
});

// Behavior: the page is never labeled "Admin" or "App settings"; those names
// are gone (settings live at the org and project levels only).
test('never says "Admin" or "App settings"', () => {
  open("/org-settings/members");
  expect(document.body).not.toHaveTextContent(/\badmin\b|app settings/i);
});
