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
 * previews, an empty name can't be saved, Custom… opens the color editor, and leaving with
 * unsaved changes asks first. OrgBranding.dom.test.tsx covers what each card
 * shows from its props. */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SAVED_DURATION_MS } from "@/components/ui/SaveBar";
import { setBranding, useBranding } from "@/features/shell";
import { PLACEHOLDER_PROJECT_THEME } from "@/features/branding";
import { ORG_THEME_SAVE_PROBLEM, OrgBrandingTab } from "./OrgBrandingTab";
import { savedOrgCustomTheme } from "./orgBrandingSession";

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
  // The color editor opens on the person's theme
  document.documentElement.setAttribute("data-theme", "dark");
  created = 0;
  revoked.length = 0;
  // jsdom has no object URLs; hand out numbered ones and record which are freed
  // (assigned, not stubbed, so the router keeps the real URL constructor)
  URL.createObjectURL = () => `blob:logo-${++created}`;
  URL.revokeObjectURL = (url: string) => void revoked.push(url);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("data-theme");
  setBranding({ orgName: "Demo Lab", orgLogoUrl: null });
});

const card = (name: string) => screen.getByRole("region", { name });
const nameField = () => within(card("Org name")).getByRole("textbox", { name: "Name" });
const logo = () => within(card("Org logo")).getByRole("img");
const preset = (name: string) => within(card("Default theme")).getByRole("radio", { name });
const saveBar = () => screen.queryByRole("region", { name: "Save changes" });
/** Types a hex into one of the editor's color fields and closes it. */
async function setColor(user: ReturnType<typeof userEvent.setup>, label: string, hex: string) {
  const button = within(card("Default theme"))
    .getAllByRole("button")
    .find((b) => b.textContent?.startsWith(label))!;
  await user.click(button);
  const field = screen.getByRole("textbox", { name: "Hex value" });
  await user.clear(field);
  await user.type(field, hex);
  await user.keyboard("{Escape}");
}

const svg = (name = "logo.svg") => new File(["<svg/>"], name, { type: "image/svg+xml" });

// Behavior: the tab starts from the org name and logo the sidebar shows, so
// saving any field never makes the sidebar jump to a different name.
test("starts from the sidebar's org name and logo, and saving another field keeps them", async () => {
  const user = userEvent.setup();
  setBranding({ orgName: "Sample Works", orgLogoUrl: "/org.svg" });
  renderTab();
  expect(nameField()).toHaveValue("Sample Works");
  expect(logo()).toHaveAttribute("src", "/org.svg");

  await user.click(preset("Graphite"));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByTestId("sidebar-brand")).toHaveTextContent("Sample Works | /org.svg");
});

// Behavior: after Save, "Changes saved" shows for a moment, then the bar
// hides and a keyboard user's focus goes back to the field they edited
// rather than falling to the page.
test("after Save, the bar says Changes saved, then hides and focus goes back to the field", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderTab();

    await user.type(nameField(), "!");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(saveBar()).toHaveTextContent("Changes saved");

    act(() => vi.advanceTimersByTime(SAVED_DURATION_MS));
    expect(saveBar()).toBeNull();
    expect(nameField()).toHaveFocus();
  } finally {
    vi.useRealTimers();
  }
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

  await user.upload(screen.getByLabelText("Choose a file"), svg());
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

  await user.upload(screen.getByLabelText("Choose a file"), svg());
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
  await user.type(nameField(), "Sample Works");
  await user.upload(screen.getByLabelText("Choose a file"), svg());
  await user.click(preset("Graphite"));
  await user.click(screen.getByRole("button", { name: "Discard changes" }));

  expect(nameField()).toHaveValue("Demo Lab");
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

  await user.upload(screen.getByLabelText("Choose a file"), svg());
  expect(logo()).toHaveAttribute("src", "blob:logo-1");

  await user.upload(
    screen.getByLabelText("Choose a file"),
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
    screen.getByLabelText("Choose a file"),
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
  await user.type(nameField(), "  Sample Works  ");
  await user.upload(screen.getByLabelText("Choose a file"), svg());
  await user.click(preset("Graphite"));
  await user.click(screen.getByRole("button", { name: "Save" }));

  // Saved trimmed, with the bar gone and the preview kept, as it's shown now
  expect(nameField()).toHaveValue("Sample Works");
  expect(logo()).toHaveAttribute("src", "blob:logo-1");
  expect(preset("Graphite")).toBeChecked();
  expect(saveBar()).toHaveTextContent("Changes saved");
  expect(screen.getByTestId("sidebar-brand")).toHaveTextContent("Sample Works | blob:logo-1");

  // The saved logo stays in the sidebar after the tab closes
  unmount();
  expect(revoked).toEqual([]);

  renderTab();
  expect(nameField()).toHaveValue("Sample Works");
  expect(logo()).toHaveAttribute("src", "blob:logo-1");
  expect(preset("Graphite")).toBeChecked();

  // Replacing the saved logo and saving frees the old one; back to the default saves no logo
  await user.upload(screen.getByLabelText("Choose a file"), svg());
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(revoked).toEqual(["blob:logo-1"]);
  await user.click(screen.getByRole("button", { name: "Use the Prometheus logo" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(revoked).toEqual(["blob:logo-1", "blob:logo-2"]);
  expect(screen.getByTestId("sidebar-brand")).toHaveTextContent("Sample Works | default");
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
  expect(screen.getByTestId("sidebar-brand")).toHaveTextContent("Demo Lab | default");

  // Still blank: the error stays
  await user.type(nameField(), " ");
  expect(nameField()).toHaveAttribute("aria-invalid", "true");

  await user.type(nameField(), "Sample Works");
  expect(nameField()).not.toHaveAttribute("aria-invalid");
  expect(within(card("Org name")).queryByRole("alert")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(nameField()).toHaveValue("Sample Works");
  expect(saveBar()).toHaveTextContent("Changes saved");
});

// Behavior: Discard changes also clears the name error.
test("Discard changes clears the name error", async () => {
  const user = userEvent.setup();
  renderTab();

  await user.clear(nameField());
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(nameField()).toHaveAttribute("aria-invalid", "true");

  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(nameField()).toHaveValue("Demo Lab");
  expect(nameField()).not.toHaveAttribute("aria-invalid");
});

// Behavior: Custom… opens the same color editor as a project, for the org
// default, with Figma's hint. The save bar lists the color changes, and Save
// keeps them for the session.
test("Custom… opens the color editor, and Save keeps the org's colors", async () => {
  const user = userEvent.setup();
  renderTab();
  const theme = card("Default theme");
  expect(theme).toHaveTextContent("Custom… opens the same color editor as a project, for the org default.");
  expect(within(theme).queryByRole("radiogroup", { name: "Colors for" })).toBeNull();

  await user.click(preset("Custom…"));
  expect(within(theme).getByRole("radiogroup", { name: "Colors for" })).toBeInTheDocument();
  // One preset row: the card's own
  expect(within(theme).getAllByRole("radiogroup", { name: "Preset" })).toHaveLength(1);
  expect(saveBar()).toHaveTextContent("Unsaved changes · Default theme");

  await setColor(user, "Primary", "#1D4ED8");
  expect(saveBar()).toHaveTextContent("Unsaved changes · Default theme, Default theme (dark colors)");

  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(saveBar()).toHaveTextContent("Changes saved");
  expect(savedOrgCustomTheme().colors.dark.primary).toBe("#1D4ED8");
  expect(preset("Custom…")).toBeChecked();
});

// Behavior: the Custom… colors count only while Custom… is picked. Picking
// another preset drops them from the save bar and the save.
test("another preset leaves the Custom… colors out", async () => {
  const user = userEvent.setup();
  renderTab();
  await user.click(preset("Custom…"));
  await setColor(user, "Primary", "#1D4ED8");

  await user.click(preset("Graphite"));
  expect(saveBar()).toHaveTextContent("Unsaved changes · Default theme");
  expect(saveBar()).not.toHaveTextContent("dark colors");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(savedOrgCustomTheme().colors.dark.primary).toBe(PLACEHOLDER_PROJECT_THEME.dark.primary);
});

// Behavior: Save is all or nothing, with the same contrast rule as a
// project. A Custom… color that fails moves focus to the warning and the bar
// says why. An empty name blocks it too, with focus on the name. Nothing is
// saved either way.
test("a failing Custom… color or an empty name blocks the whole save", async () => {
  const user = userEvent.setup();
  renderTab();
  await user.click(preset("Custom…"));
  await user.click(screen.getByRole("switch", { name: "Linked" }));
  // A darker gray than #808080 fails the same way with fewer pairs, so the
  // suggestion search behind each check stays quick enough for CI
  await setColor(user, "Panels", "#5A5A5A");
  await user.type(nameField(), "!");

  await user.click(screen.getByRole("button", { name: "Save" }));
  const warning = within(card("Default theme")).getByRole("alert");
  expect(warning.parentElement).toHaveFocus();
  expect(warning).toHaveTextContent("Muted text on Panels is hard to read.");
  expect(saveBar()).toHaveTextContent(ORG_THEME_SAVE_PROBLEM);
  expect(screen.getByTestId("sidebar-brand")).toHaveTextContent("Demo Lab |");

  // Fixing the colors brings the changed fields back, and failing again
  // doesn't say why until another Save
  await setColor(user, "Panels", "#1E293B");
  expect(saveBar()).not.toHaveTextContent(ORG_THEME_SAVE_PROBLEM);
  await setColor(user, "Panels", "#5A5A5A");
  expect(saveBar()).toHaveTextContent("Unsaved changes");
  expect(saveBar()).not.toHaveTextContent(ORG_THEME_SAVE_PROBLEM);

  await user.clear(nameField());
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(nameField()).toHaveFocus();

  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(saveBar()).toBeNull();
  expect(preset("Prometheus (default)")).toBeChecked();
  expect(savedOrgCustomTheme().colors.dark.panels).toBe(PLACEHOLDER_PROJECT_THEME.dark.panels);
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
  expect(nameField()).toHaveValue("Demo Lab!");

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

  await user.upload(screen.getByLabelText("Choose a file"), svg());
  unmount();
  expect(revoked).toEqual(["blob:logo-1"]);
});

// Behavior: two logo changes in one batch (a drop, then "Use the Prometheus
// logo", before React renders) leave no preview unfreed.
test("a drop and Use the Prometheus logo in one batch free the dropped preview", () => {
  renderTab();
  const input = screen.getByLabelText("Choose a file");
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
