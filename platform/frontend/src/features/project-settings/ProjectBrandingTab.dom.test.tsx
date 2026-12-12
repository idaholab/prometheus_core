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

/* Project settings › Branding & customization with its controls working
 * (PPLT-620): the preview follows the draft, the save bar names what changed,
 * Discard puts it back, Save writes the branding store (so the sidebar header
 * and the browser tab change), a chosen logo previews, the name and short
 * name are checked, and leaving with unsaved changes asks first. */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NAV_PATHS } from "@/app/paths";
import { SAVED_DURATION_MS } from "@/components/ui/SaveBar";
import { LeftPanel, setBranding } from "@/features/shell";
import { ProjectBrandingTab } from "./ProjectBrandingTab";
import {
  EMPTY_NAME_ERROR,
  EMPTY_SHORT_NAME_ERROR,
  LONG_SHORT_NAME_ERROR,
  SHORT_NAME_MAX,
} from "./useProjectBrandingDraft";

const PLACEHOLDER = {
  projectName: "Reactor Design",
  projectShortName: "RD",
  projectTagline: "Core and plant design, microreactor",
  projectLogoUrl: null,
  orgName: "Demo Lab",
  orgLogoUrl: null,
};

let urls = 0;
const createObjectURL = vi.fn(() => `blob:logo-${++urls}`);
const revokeObjectURL = vi.fn();

beforeEach(() => {
  urls = 0;
  // OnThisPage reads it when a link is clicked; jsdom has none
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  // jsdom has no object URLs
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  document.title = "Prometheus";
});

afterEach(() => {
  setBranding(PLACEHOLDER);
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

/** The app's own sidebar, whose header reads the branding store and sets the tab title. */
const sidebarElement = <LeftPanel isOpen onToggle={() => {}} navPaths={NAV_PATHS} onNewChat={() => {}} />;

function renderTab() {
  const router = createMemoryRouter(
    [
      {
        path: "/project-settings/branding",
        element: (
          <>
            {sidebarElement}
            <Link to="/jobs">Jobs</Link>
            <ProjectBrandingTab />
          </>
        ),
      },
      { path: "/jobs", element: <p>Jobs page</p> },
    ],
    { initialEntries: ["/project-settings/branding"] },
  );
  const view = render(<RouterProvider router={router} />);
  return { router, ...view };
}

const field = (name: string) => screen.getByRole("textbox", { name });
const preview = () => screen.getByRole("figure");
const sidebar = () => screen.getByRole("complementary");
const saveBar = () => screen.queryByRole("region", { name: "Save changes" });
const svg = (name = "logo.svg") => new File(["<svg/>"], name, { type: "image/svg+xml" });

// Behavior: the preview follows the name and tagline as they're typed, while
// the sidebar keeps the saved values. Clearing the tagline hides its line.
test("the preview updates as you type, and an empty tagline hides that line", async () => {
  const user = userEvent.setup();
  renderTab();

  await user.clear(field("Project name"));
  await user.type(field("Project name"), "Core Physics");
  expect(preview()).toHaveTextContent("Core Physics");
  expect(sidebar()).toHaveTextContent("Reactor Design");

  await user.clear(field("Tagline"));
  await user.type(field("Tagline"), "Neutronics");
  expect(preview()).toHaveTextContent("Neutronics");

  await user.clear(field("Tagline"));
  expect(preview()).not.toHaveTextContent("Neutronics");
  expect(preview().querySelectorAll("p")).toHaveLength(2);
});

// Behavior: the save bar names only the fields that changed, in card order,
// and undoing an edit by hand drops it from the list.
test("the save bar lists only the changed fields, and drops one put back by hand", async () => {
  const user = userEvent.setup();
  renderTab();
  expect(saveBar()).not.toBeInTheDocument();

  await user.type(field("Tagline"), "!");
  await user.type(field("Project name"), "!");
  expect(saveBar()).toHaveTextContent("Unsaved changes · Project name, Tagline");

  await user.type(field("Project name"), "{Backspace}");
  expect(saveBar()).toHaveTextContent("Unsaved changes · Tagline");

  await user.type(field("Tagline"), "{Backspace}");
  expect(saveBar()).not.toBeInTheDocument();
});

// Behavior: Discard changes puts every field, the logo and the preview back.
test("Discard changes puts everything back", async () => {
  const user = userEvent.setup();
  renderTab();

  await user.clear(field("Project name"));
  await user.type(field("Short name"), "X");
  await user.upload(screen.getByLabelText("Choose a file"), svg());
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByText(EMPTY_NAME_ERROR)).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Discard changes" }));

  expect(field("Project name")).toHaveValue("Reactor Design");
  expect(field("Short name")).toHaveValue("RD");
  expect(preview()).toHaveTextContent("Reactor Design");
  expect(within(preview()).queryByRole("presentation")).not.toBeInTheDocument();
  expect(screen.queryByText(EMPTY_NAME_ERROR)).not.toBeInTheDocument();
  expect(saveBar()).not.toBeInTheDocument();
  // The discarded preview's object URL is freed
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:logo-1");
});

// Behavior: Save keeps the changes for the session: the sidebar header and
// the browser tab show the new name, short name, tagline and logo, the bar
// goes away, and the saved values stay after the tab is closed and opened.
test("Save updates the sidebar header and the browser tab", async () => {
  const user = userEvent.setup();
  const { unmount } = renderTab();
  expect(document.title).toBe("RD");

  await user.clear(field("Project name"));
  await user.type(field("Project name"), "  Core Physics ");
  await user.clear(field("Short name"));
  await user.type(field("Short name"), "CP");
  await user.clear(field("Tagline"));
  await user.upload(screen.getByLabelText("Choose a file"), svg());
  await user.click(screen.getByRole("button", { name: "Save" }));

  // The bar says so, rather than vanishing with focus in it
  expect(saveBar()).toHaveTextContent("Changes saved");
  expect(screen.getByRole("status")).toHaveTextContent("Changes saved");
  expect(within(sidebar()).getByRole("heading", { name: "Core Physics" })).toBeInTheDocument();
  expect(sidebar()).not.toHaveTextContent("Core and plant design");
  expect(within(sidebar()).getByRole("presentation")).toHaveAttribute("src", "blob:logo-1");
  expect(document.title).toBe("CP");
  // Trimmed on save
  expect(field("Project name")).toHaveValue("Core Physics");
  // A saved logo stays shown, so it isn't freed
  expect(revokeObjectURL).not.toHaveBeenCalled();

  unmount();
  expect(revokeObjectURL).not.toHaveBeenCalled();
  renderTab();
  expect(field("Project name")).toHaveValue("Core Physics");
  expect(saveBar()).not.toBeInTheDocument();
});

// Behavior: a chosen SVG or PNG previews in the Logo card and the header
// preview before saving, and choosing another frees the first preview.
test("a chosen logo previews before saving", async () => {
  const user = userEvent.setup();
  renderTab();
  const logoCard = screen.getByRole("region", { name: "Logo" });

  await user.upload(screen.getByLabelText("Choose a file"), svg());
  expect(within(logoCard).getByRole("img", { name: "Reactor Design" })).toHaveAttribute("src", "blob:logo-1");
  expect(within(preview()).getByRole("presentation")).toHaveAttribute("src", "blob:logo-1");
  expect(within(sidebar()).queryByRole("presentation")).not.toBeInTheDocument();
  expect(saveBar()).toHaveTextContent("Unsaved changes · Logo");

  await user.upload(
    screen.getByLabelText("Choose a file"),
    new File(["png"], "logo.png", { type: "image/png" }),
  );
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:logo-1");
  expect(within(preview()).getByRole("presentation")).toHaveAttribute("src", "blob:logo-2");
});

// Behavior: "Use the org logo" clears the project's own logo, so the org's
// shows, and Save makes the sidebar fall back to it too.
test("Use the org logo goes back to the org's logo", async () => {
  const user = userEvent.setup();
  setBranding({ projectLogoUrl: "/project.svg", orgLogoUrl: "/org.svg" });
  renderTab();
  const logoCard = screen.getByRole("region", { name: "Logo" });
  expect(within(logoCard).getByRole("img", { name: "Reactor Design" })).toHaveAttribute(
    "src",
    "/project.svg",
  );

  await user.click(screen.getByRole("button", { name: "Use the org logo" }));
  expect(within(logoCard).getByRole("img", { name: "Reactor Design" })).toHaveAttribute("src", "/org.svg");
  expect(saveBar()).toHaveTextContent("Unsaved changes · Logo");
  // Not an object URL this page made, so nothing to free
  expect(revokeObjectURL).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(within(sidebar()).getByRole("presentation")).toHaveAttribute("src", "/org.svg");
});

// Behavior: saving with an empty name or short name is turned away, with the
// error under each field, marked invalid and read out with it. Fixing the
// field clears its error as you type.
test("an empty project name or short name blocks saving with an inline error", async () => {
  const user = userEvent.setup();
  renderTab();

  await user.clear(field("Project name"));
  await user.clear(field("Short name"));
  // No error before a save is tried
  expect(field("Project name")).not.toHaveAttribute("aria-invalid");
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(sidebar()).toHaveTextContent("Reactor Design");
  expect(saveBar()).toBeInTheDocument();
  expect(field("Project name")).toHaveAttribute("aria-invalid", "true");
  expect(field("Project name")).toHaveAccessibleDescription(EMPTY_NAME_ERROR);
  expect(field("Short name")).toHaveAttribute("aria-invalid", "true");
  expect(field("Short name")).toHaveAccessibleDescription(
    `${EMPTY_SHORT_NAME_ERROR} Up to 6 characters. Used where space is tight: the collapsed rail and the browser tab.`,
  );

  await user.type(field("Project name"), "Core Physics");
  expect(field("Project name")).not.toHaveAttribute("aria-invalid");
  expect(screen.queryByText(EMPTY_NAME_ERROR)).not.toBeInTheDocument();
  expect(screen.getByText(EMPTY_SHORT_NAME_ERROR)).toBeInTheDocument();

  // Spaces alone count as empty
  await user.type(field("Short name"), "   ");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByText(EMPTY_SHORT_NAME_ERROR)).toBeInTheDocument();
  expect(sidebar()).toHaveTextContent("Reactor Design");
});

// Behavior: a turned-away Save moves focus to the first field that's wrong,
// in card order, so a keyboard or screen reader user lands on its error.
test("a turned-away Save moves focus to the first wrong field", async () => {
  const user = userEvent.setup();
  renderTab();

  await user.clear(field("Project name"));
  await user.clear(field("Short name"));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(field("Project name")).toHaveFocus();

  // Fixed the name, so the next Save lands on the short name
  await user.type(field("Project name"), "Core Physics");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(field("Short name")).toHaveFocus();
  expect(field("Short name")).toHaveAccessibleDescription(expect.stringContaining(EMPTY_SHORT_NAME_ERROR));
});

// Behavior: the short name has a length limit, so it fits the collapsed rail.
test("a short name over the limit blocks saving", async () => {
  const user = userEvent.setup();
  renderTab();

  await user.clear(field("Short name"));
  await user.type(field("Short name"), "X".repeat(SHORT_NAME_MAX + 1));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(field("Short name")).toHaveAccessibleDescription(expect.stringContaining(LONG_SHORT_NAME_ERROR));
  expect(document.title).not.toBe("X".repeat(SHORT_NAME_MAX + 1));

  await user.type(field("Short name"), "{Backspace}");
  expect(screen.queryByText(LONG_SHORT_NAME_ERROR)).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(saveBar()).toHaveTextContent("Changes saved");
});

// Behavior: after Save, "Changes saved" shows for a moment, then the bar
// hides and a keyboard user's focus goes back to the field they edited
// rather than falling to the page.
test("after Save, the bar says Changes saved, then hides and focus goes back to the field", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderTab();

    await user.type(field("Tagline"), "!");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(saveBar()).toHaveTextContent("Changes saved");

    act(() => vi.advanceTimersByTime(SAVED_DURATION_MS));
    expect(saveBar()).not.toBeInTheDocument();
    expect(field("Tagline")).toHaveFocus();
  } finally {
    vi.useRealTimers();
  }
});

// Behavior: leaving the page with unsaved changes asks first, and staying
// keeps the changes. With nothing unsaved, it doesn't ask.
test("leaving with unsaved changes asks first", async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const { router } = renderTab();

  await user.type(field("Tagline"), "!");
  await user.click(screen.getByRole("link", { name: "Jobs" }));
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(router.state.location.pathname).toBe("/project-settings/branding");
  expect(saveBar()).toHaveTextContent("Tagline");

  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  await user.click(screen.getByRole("link", { name: "Jobs" }));
  expect(await screen.findByText("Jobs page")).toBeInTheDocument();
  expect(confirm).toHaveBeenCalledOnce();
});

// Behavior: closing the tab with an unsaved logo frees its preview.
test("closing the tab frees an unsaved logo preview", async () => {
  const user = userEvent.setup();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  renderTab();

  await user.upload(screen.getByLabelText("Choose a file"), svg());
  await user.click(screen.getByRole("link", { name: "Jobs" }));
  expect(await screen.findByText("Jobs page")).toBeInTheDocument();
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:logo-1");
});

// Behavior: a Save turned away by an error, then Discard changes, frees the
// unsaved logo but keeps the saved one, which the sidebar still shows.
test("Discard after a blocked Save keeps the saved logo and frees the unsaved one", async () => {
  const user = userEvent.setup();
  renderTab();
  const input = screen.getByLabelText("Choose a file");

  await user.upload(input, svg());
  await user.click(screen.getByRole("button", { name: "Save" }));
  await user.upload(input, svg("other.svg"));
  await user.clear(field("Project name"));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(field("Project name")).toHaveAttribute("aria-invalid", "true");

  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(within(sidebar()).getByRole("presentation")).toHaveAttribute("src", "blob:logo-1");
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:logo-2");
  expect(revokeObjectURL).not.toHaveBeenCalledWith("blob:logo-1");
});

// Behavior: two logo changes in one batch (a drop, then "Use the org logo",
// before React renders) leave no preview unfreed, because the draft updates
// build on each other rather than on the draft the handlers first saw.
test("a drop and Use the org logo in one batch free the dropped preview", () => {
  renderTab();
  const input = screen.getByLabelText("Choose a file");
  const orgLogo = screen.getByRole("button", { name: "Use the org logo" });

  act(() => {
    Object.defineProperty(input, "files", { value: [svg()], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    orgLogo.click();
  });

  expect(createObjectURL).toHaveBeenCalledOnce();
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:logo-1");
  expect(saveBar()).not.toBeInTheDocument();
});
