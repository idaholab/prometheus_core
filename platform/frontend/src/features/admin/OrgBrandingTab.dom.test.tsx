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

/* Org settings › Branding & customization with its controls working (PPLT-618):
 * the save bar lists exactly the changed fields, Discard puts them back, Save
 * keeps them for the session (and in the sidebar's branding), the logo
 * previews, an empty name can't be saved, Custom… is disabled, and leaving with
 * unsaved changes asks first. OrgBranding.dom.test.tsx covers what each card
 * shows from its props. */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setBranding, useBranding } from "@/features/shell";
import { OrgBrandingTab } from "./OrgBrandingTab";
import { resetSavedOrgBranding } from "./orgBrandingSession";

/** What the sidebar header reads from the branding store. */
function SidebarBrand() {
  const { orgName, orgLogoUrl } = useBranding();
  return <p data-testid="sidebar-brand">{`${orgName} | ${orgLogoUrl ?? "default"}`}</p>;
}

function renderTab() {
  const router = createMemoryRouter(
    [
      {
        path: "/org-settings/branding",
        element: (
          <>
            <SidebarBrand />
            <Link to="/jobs">Jobs</Link>
            <OrgBrandingTab />
          </>
        ),
      },
      { path: "/jobs", element: <p>Jobs page</p> },
    ],
    { initialEntries: ["/org-settings/branding"] },
  );
  const view = render(<RouterProvider router={router} />);
  return { router, ...view };
}

let created = 0;
const revoked: string[] = [];

beforeEach(() => {
  created = 0;
  revoked.length = 0;
  // jsdom has no object URLs; hand out numbered ones and record which are freed
  // (assigned, not stubbed, so the router keeps the real URL constructor)
  URL.createObjectURL = () => `blob:logo-${++created}`;
  URL.revokeObjectURL = (url: string) => void revoked.push(url);
});

afterEach(() => {
  vi.restoreAllMocks();
  resetSavedOrgBranding();
  setBranding({ orgName: "INL", orgLogoUrl: null });
});

const card = (name: string) => screen.getByRole("region", { name });
const nameField = () => within(card("Org name")).getByRole("textbox", { name: "Name" });
const logo = () => within(card("Org logo")).getByRole("img");
const preset = (name: string) => within(card("Default theme")).getByRole("radio", { name });
const saveBar = () => screen.queryByTestId("save-bar");
const svg = (name = "logo.svg") => new File(["<svg/>"], name, { type: "image/svg+xml" });

// Behavior: the tab starts from the org name and logo the sidebar shows, so
// saving any field never makes the sidebar jump to a different name.
test("starts from the sidebar's org name and logo, and saving another field keeps them", async () => {
  const user = userEvent.setup();
  setBranding({ orgName: "Idaho Lab", orgLogoUrl: "/org.svg" });
  renderTab();
  expect(nameField()).toHaveValue("Idaho Lab");
  expect(logo()).toHaveAttribute("src", "/org.svg");

  await user.click(preset("Graphite"));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByTestId("sidebar-brand")).toHaveTextContent("Idaho Lab | /org.svg");
});

// Behavior: editing the name, choosing a logo and picking a preset each add
// that field, and only that field, to "Unsaved changes · …", in card order.
test("each edit adds just its own field to the save bar", async () => {
  const user = userEvent.setup();
  renderTab();
  expect(saveBar()).toBeNull();

  await user.click(preset("Graphite"));
  expect(saveBar()).toHaveTextContent("Unsaved changes · Default theme");

  await user.type(nameField(), "!");
  expect(saveBar()).toHaveTextContent("Unsaved changes · Org name, Default theme");

  await user.upload(screen.getByTestId("file-drop-input"), svg());
  expect(saveBar()).toHaveTextContent("Unsaved changes · Org name, Org logo, Default theme");
});

// Behavior: undoing each change by hand drops it from the list, and the bar
// goes away once nothing differs from the saved values.
test("undoing a change by hand drops it, and the bar goes once nothing is left", async () => {
  const user = userEvent.setup();
  renderTab();

  await user.type(nameField(), "!");
  await user.click(preset("Lab green"));
  expect(saveBar()).toHaveTextContent("Unsaved changes · Org name, Default theme");

  await user.type(nameField(), "{Backspace}");
  expect(saveBar()).toHaveTextContent("Unsaved changes · Default theme");

  await user.click(preset("Prometheus (default)"));
  expect(saveBar()).toBeNull();
});

// Behavior: choosing a logo and then going back to the Prometheus logo undoes
// the logo change too, and frees the preview.
test("Use the Prometheus logo after choosing one undoes the logo change", async () => {
  const user = userEvent.setup();
  renderTab();

  await user.upload(screen.getByTestId("file-drop-input"), svg());
  await user.click(screen.getByRole("button", { name: "Use the Prometheus logo" }));

  expect(logo()).toHaveAccessibleName("Prometheus logo");
  expect(revoked).toEqual(["blob:logo-1"]);
  expect(saveBar()).toBeNull();
});

// Behavior: Discard changes puts every field back to its saved value, frees
// the logo preview and hides the bar.
test("Discard changes puts everything back", async () => {
  const user = userEvent.setup();
  renderTab();

  await user.clear(nameField());
  await user.type(nameField(), "Idaho Lab");
  await user.upload(screen.getByTestId("file-drop-input"), svg());
  await user.click(preset("Graphite"));
  await user.click(screen.getByRole("button", { name: "Discard changes" }));

  expect(nameField()).toHaveValue("INL");
  expect(logo()).toHaveAccessibleName("Prometheus logo");
  expect(preset("Prometheus (default)")).toBeChecked();
  expect(revoked).toEqual(["blob:logo-1"]);
  expect(saveBar()).toBeNull();
});

// Behavior: a chosen SVG or PNG previews in the logo box before saving, and
// choosing another frees the one it replaces.
test("a chosen SVG or PNG previews in the logo box", async () => {
  const user = userEvent.setup();
  renderTab();
  expect(logo()).toHaveAccessibleName("Prometheus logo");

  await user.upload(screen.getByTestId("file-drop-input"), svg());
  expect(logo()).toHaveAttribute("src", "blob:logo-1");

  await user.upload(
    screen.getByTestId("file-drop-input"),
    new File(["png"], "logo.png", { type: "image/png" }),
  );
  expect(logo()).toHaveAttribute("src", "blob:logo-2");
  expect(revoked).toEqual(["blob:logo-1"]);
});

// Behavior: a file that isn't an SVG or PNG is turned away and nothing changes.
test("a file that isn't an SVG or PNG doesn't change the logo", async () => {
  const user = userEvent.setup({ applyAccept: false });
  renderTab();

  await user.upload(
    screen.getByTestId("file-drop-input"),
    new File(["jpg"], "logo.jpg", { type: "image/jpeg" }),
  );

  expect(screen.getByRole("alert")).toHaveTextContent("logo.jpg can't be used. Choose SVG or PNG.");
  expect(logo()).toHaveAccessibleName("Prometheus logo");
  expect(created).toBe(0);
  expect(saveBar()).toBeNull();
});

// Behavior: Save keeps the changes, the page shows the saved values with no
// bar, the sidebar's branding shows the new name and logo, and the saved
// values are still there after leaving the tab and coming back.
test("Save keeps the changes for the session and the page shows them", async () => {
  const user = userEvent.setup();
  const { unmount } = renderTab();

  await user.clear(nameField());
  await user.type(nameField(), "  Idaho Lab  ");
  await user.upload(screen.getByTestId("file-drop-input"), svg());
  await user.click(preset("Graphite"));
  await user.click(screen.getByRole("button", { name: "Save" }));

  // Saved trimmed, with the bar gone and the preview kept, as it's shown now
  expect(nameField()).toHaveValue("Idaho Lab");
  expect(logo()).toHaveAttribute("src", "blob:logo-1");
  expect(preset("Graphite")).toBeChecked();
  expect(saveBar()).toBeNull();
  expect(screen.getByTestId("sidebar-brand")).toHaveTextContent("Idaho Lab | blob:logo-1");

  // The saved logo stays in the sidebar after the tab closes
  unmount();
  expect(revoked).toEqual([]);

  renderTab();
  expect(nameField()).toHaveValue("Idaho Lab");
  expect(logo()).toHaveAttribute("src", "blob:logo-1");
  expect(preset("Graphite")).toBeChecked();

  // Replacing the saved logo and saving frees the old one; back to the default saves no logo
  await user.upload(screen.getByTestId("file-drop-input"), svg());
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(revoked).toEqual(["blob:logo-1"]);
  await user.click(screen.getByRole("button", { name: "Use the Prometheus logo" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(revoked).toEqual(["blob:logo-1", "blob:logo-2"]);
  expect(screen.getByTestId("sidebar-brand")).toHaveTextContent("Idaho Lab | default");
});

// Behavior: an empty (or blank) name blocks Save with an inline error tied to
// the field; typing a name clears it, and then Save goes through.
test("an empty org name blocks saving with an inline error", async () => {
  const user = userEvent.setup();
  renderTab();

  await user.clear(nameField());
  await user.type(nameField(), "   ");
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(nameField()).toHaveAttribute("aria-invalid", "true");
  expect(nameField()).toHaveAccessibleDescription("Enter the org's name.");
  expect(within(card("Org name")).getByRole("alert")).toHaveTextContent("Enter the org's name.");
  expect(saveBar()).toHaveTextContent("Unsaved changes · Org name");
  expect(screen.getByTestId("sidebar-brand")).toHaveTextContent("INL | default");

  // Still blank: the error stays
  await user.type(nameField(), " ");
  expect(nameField()).toHaveAttribute("aria-invalid", "true");

  await user.type(nameField(), "Idaho Lab");
  expect(nameField()).not.toHaveAttribute("aria-invalid");
  expect(within(card("Org name")).queryByRole("alert")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(nameField()).toHaveValue("Idaho Lab");
  expect(saveBar()).toBeNull();
});

// Behavior: Discard changes also clears the name error.
test("Discard changes clears the name error", async () => {
  const user = userEvent.setup();
  renderTab();

  await user.clear(nameField());
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(nameField()).toHaveAttribute("aria-invalid", "true");

  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(nameField()).toHaveValue("INL");
  expect(nameField()).not.toHaveAttribute("aria-invalid");
});

// Behavior: Custom… shows but can't be picked, with a note saying why.
test("Custom… is visible but disabled, with a note", async () => {
  const user = userEvent.setup();
  renderTab();

  expect(preset("Custom…")).toBeDisabled();
  await user.click(screen.getByText("Custom…"));
  expect(preset("Prometheus (default)")).toBeChecked();
  expect(saveBar()).toBeNull();
  expect(card("Default theme")).toHaveTextContent("It isn't available yet");
});

// Behavior: leaving the page with unsaved changes asks first; staying keeps
// the changes, and a reload is held too. With nothing unsaved it doesn't ask.
test("leaving the page with unsaved changes asks first", async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const { router } = renderTab();

  await user.type(nameField(), "!");
  const reload = new Event("beforeunload", { cancelable: true });
  act(() => void window.dispatchEvent(reload));
  expect(reload.defaultPrevented).toBe(true);

  await user.click(screen.getByRole("link", { name: "Jobs" }));
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(router.state.location.pathname).toBe("/org-settings/branding");
  expect(nameField()).toHaveValue("INL!");

  // Undone by hand, nothing is unsaved, so leaving doesn't ask
  await user.type(nameField(), "{Backspace}");
  await user.click(screen.getByRole("link", { name: "Jobs" }));
  expect(await screen.findByText("Jobs page")).toBeInTheDocument();
  expect(confirm).toHaveBeenCalledOnce();
});

// Behavior: closing the tab with an unsaved logo frees its preview.
test("closing the tab frees an unsaved logo preview", async () => {
  const user = userEvent.setup();
  const { unmount } = renderTab();

  await user.upload(screen.getByTestId("file-drop-input"), svg());
  unmount();
  expect(revoked).toEqual(["blob:logo-1"]);
});

// Behavior: two logo changes in one batch (a drop, then "Use the Prometheus
// logo", before React renders) leave no preview unfreed.
test("a drop and Use the Prometheus logo in one batch free the dropped preview", () => {
  renderTab();
  const input = screen.getByTestId("file-drop-input");
  const useDefault = screen.getByRole("button", { name: "Use the Prometheus logo" });

  act(() => {
    Object.defineProperty(input, "files", { value: [svg()], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    useDefault.click();
  });

  expect(created).toBe(1);
  expect(revoked).toEqual(["blob:logo-1"]);
  expect(saveBar()).toBeNull();
});
