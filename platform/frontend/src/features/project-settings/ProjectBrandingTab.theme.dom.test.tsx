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

/* Project settings › Branding & customization's Theme card with its controls
 * working (PPLT-622), on the tab with the Name and Logo cards: presets fill
 * the colors, each set keeps its own edits, Linked works out Panels and
 * Lines, the preview follows the edits, the contrast check names what fails
 * and blocks Save, and "Use the org theme" goes back to the org's colors. The
 * tab has one save bar and one leave guard for both drafts, and Save is all
 * or nothing. ThemeCard.dom.test.tsx covers what the card shows from its
 * props, and ProjectBrandingTab.dom.test.tsx the Name and Logo cards. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setBranding, useBranding } from "@/features/shell";
import {
  linkedBase,
  PLACEHOLDER_ORG_THEME,
  PLACEHOLDER_PRESET_COLORS,
  PLACEHOLDER_PROJECT_THEME,
  savedProjectTheme,
} from "@/features/branding";
import { ProjectBrandingTab, THEME_SAVE_PROBLEM } from "./ProjectBrandingTab.tsx";
import { EMPTY_NAME_ERROR } from "./useProjectBrandingDraft.ts";

type User = ReturnType<typeof userEvent.setup>;

const PLACEHOLDER_BRANDING = {
  projectName: "Prometheus",
  projectShortName: "P",
  projectTagline: "Agentic engineering analysis",
  projectLogoUrl: null,
  orgName: "Demo Lab",
  orgLogoUrl: null,
};

/** The saved project name, as the sidebar would show it. */
function SavedName() {
  return <h2>{useBranding().projectName}</h2>;
}

function renderSection() {
  const router = createMemoryRouter(
    [
      {
        path: "/project-settings/branding",
        element: (
          <>
            <Link to="/jobs">Jobs</Link>
            <SavedName />
            <ProjectBrandingTab />
          </>
        ),
      },
      { path: "/jobs", element: <p>Jobs page</p> },
    ],
    { initialEntries: ["/project-settings/branding"] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

const preview = () => screen.getByRole("img", { name: /^Preview of the/ }).firstElementChild as HTMLElement;
const colorButton = (label: string) =>
  within(themeCard())
    .getAllByRole("button")
    .find((button) => button.textContent?.startsWith(label))!;
const saveBar = () => screen.queryByRole("region", { name: "Save changes" });
/** The Theme card: the tab also has the Name and Logo cards. */
const themeCard = () => screen.getByRole("region", { name: "Theme" });
const alert = () => within(themeCard()).queryByRole("alert");

/** Types a hex into a color field and closes it. */
async function setColor(user: User, label: string, hex: string) {
  await user.click(colorButton(label));
  const field = screen.getByRole("textbox", { name: "Hex value" });
  await user.clear(field);
  await user.type(field, hex);
  await user.keyboard("{Escape}");
}

beforeEach(() => {
  document.documentElement.setAttribute("data-theme", "dark");
  // OnThisPage reads it when a link is clicked; jsdom has none
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setBranding(PLACEHOLDER_BRANDING);
  document.documentElement.removeAttribute("data-theme");
});

// Behavior: it opens on the saved theme (G′.6's Custom project), passing,
// with nothing unsaved, and every status color locked and worked out.
test("opens on the saved theme with nothing unsaved and the status colors locked", () => {
  renderSection();
  expect(screen.getByRole("radio", { name: "Custom" })).toBeChecked();
  expect(colorButton("Primary")).toHaveTextContent("#0E7490");
  expect(
    screen.getByText("Color check passed. Every color meets WCAG AA in light and dark."),
  ).toBeInTheDocument();
  expect(alert()).not.toBeInTheDocument();
  expect(saveBar()).not.toBeInTheDocument();
  for (const status of ["Success", "Warning", "Error", "Info"]) {
    expect(within(themeCard()).getByRole("switch", { name: `Set ${status} myself` })).not.toBeChecked();
    // Locked, so there's no color field to open
    expect(colorButton(status)).toBeUndefined();
  }
});

// Behavior: picking a preset fills every color of both sets, and editing
// any color then switches the preset to Custom.
test("a preset fills every color, and editing one switches to Custom", async () => {
  const user = userEvent.setup();
  renderSection();
  const graphite = PLACEHOLDER_PRESET_COLORS.graphite;

  await user.click(screen.getByRole("radio", { name: "Graphite" }));
  expect(screen.getByRole("radio", { name: "Graphite" })).toBeChecked();
  expect(colorButton("Primary")).toHaveTextContent(graphite.dark.primary);
  expect(colorButton("Secondary")).toHaveTextContent(graphite.dark.secondary);
  expect(colorButton("Accent")).toHaveTextContent(graphite.dark.accent);
  expect(colorButton("Page")).toHaveTextContent(graphite.dark.page.slice(1));
  expect(colorButton("Panels")).toHaveTextContent(graphite.dark.panels.slice(1));
  expect(colorButton("Lines")).toHaveTextContent(graphite.dark.lines.slice(1));
  await user.click(screen.getByRole("radio", { name: "Light" }));
  expect(colorButton("Page")).toHaveTextContent(graphite.light.page.slice(1));
  expect(saveBar()).toHaveTextContent(
    "Unsaved changes · Theme preset, Theme (dark colors), Theme (light colors)",
  );

  await setColor(user, "Accent", "#334155");
  expect(screen.getByRole("radio", { name: "Custom" })).toBeChecked();
  expect(colorButton("Accent")).toHaveTextContent("#334155");
  // Every preset passes the contrast check
  for (const name of ["Org theme", "Lab green"]) {
    await user.click(screen.getByRole("radio", { name }));
    expect(alert()).not.toBeInTheDocument();
  }
  // Custom keeps the colors shown
  await user.click(screen.getByRole("radio", { name: "Custom" }));
  expect(colorButton("Primary")).toHaveTextContent(PLACEHOLDER_PRESET_COLORS["lab-green"].light.primary);
});

// Behavior: Dark and Light each keep their own colors, switching keeps the
// unsaved edits of both, and the preview shows the set being edited.
test("each set keeps its own edits, and the preview follows the set being edited", async () => {
  const user = userEvent.setup();
  renderSection();

  await setColor(user, "Primary", "#1D4ED8");
  expect(preview().style.getPropertyValue("--color-primary")).toBe("#1D4ED8");
  expect(saveBar()).toHaveTextContent("Unsaved changes · Theme (dark colors)");

  await user.click(screen.getByRole("radio", { name: "Light" }));
  expect(preview()).toHaveAttribute("data-theme", "light");
  expect(colorButton("Primary")).toHaveTextContent(PLACEHOLDER_PROJECT_THEME.light.primary);
  expect(preview().style.getPropertyValue("--color-base-content")).toBe("#000000");
  await setColor(user, "Primary", "#0F766E");
  expect(preview().style.getPropertyValue("--color-primary")).toBe("#0F766E");
  expect(saveBar()).toHaveTextContent("Unsaved changes · Theme (dark colors), Theme (light colors)");

  await user.click(screen.getByRole("radio", { name: "Dark" }));
  expect(colorButton("Primary")).toHaveTextContent("#1D4ED8");
  expect(preview().style.getPropertyValue("--color-primary")).toBe("#1D4ED8");

  // Undoing the edit by hand drops that set from the save bar
  await setColor(user, "Primary", PLACEHOLDER_PROJECT_THEME.dark.primary);
  expect(saveBar()).toHaveTextContent("Unsaved changes · Theme (light colors)");
  expect(saveBar()).not.toHaveTextContent("dark colors");
});

// Behavior: with Linked on, a new Page works out Panels and Lines, whose
// tiles are disabled. Off, all three can be set, and turning it back on
// works them out from Page again.
test("Linked works out Panels and Lines from Page, and off lets all three be set", async () => {
  const user = userEvent.setup();
  renderSection();
  const linked = screen.getByRole("switch", { name: "Linked" });
  expect(linked).toBeChecked();
  expect(colorButton("Panels")).toBeDisabled();
  expect(colorButton("Lines")).toBeDisabled();

  await setColor(user, "Page", "#0F172A");
  const stepped = linkedBase("#0F172A", "dark");
  expect(colorButton("Panels")).toHaveTextContent(stepped.panels.slice(1));
  expect(colorButton("Lines")).toHaveTextContent(stepped.lines.slice(1));
  expect(preview().style.getPropertyValue("--color-base-200")).toBe(stepped.panels);
  expect(preview().style.getPropertyValue("--color-base-300")).toBe(stepped.lines);

  await user.click(linked);
  expect(linked).not.toBeChecked();
  expect(colorButton("Panels")).toBeEnabled();
  expect(colorButton("Lines")).toBeEnabled();
  await setColor(user, "Panels", "#1E293B");
  await setColor(user, "Page", "#111827");
  // Off, Page doesn't move the others
  expect(colorButton("Panels")).toHaveTextContent("1E293B");

  // Linked is per set: Light's is still on
  await user.click(screen.getByRole("radio", { name: "Light" }));
  expect(screen.getByRole("switch", { name: "Linked" })).toBeChecked();
  await user.click(screen.getByRole("radio", { name: "Dark" }));

  await user.click(screen.getByRole("switch", { name: "Linked" }));
  const relinked = linkedBase("#111827", "dark");
  expect(colorButton("Panels")).toHaveTextContent(relinked.panels.slice(1));
  expect(colorButton("Lines")).toHaveTextContent(relinked.lines.slice(1));
  expect(colorButton("Panels")).toBeDisabled();
});

// Behavior: turning Linked on with colors the rule wouldn't give changes
// them, so it's a Custom theme. Off and on again with matching colors keeps
// the preset.
test("turning Linked on keeps the preset only if the colors already follow the rule", async () => {
  const user = userEvent.setup();
  renderSection();
  await user.click(screen.getByRole("radio", { name: "Graphite" }));
  await user.click(screen.getByRole("switch", { name: "Linked" }));
  expect(screen.getByRole("radio", { name: "Graphite" })).toBeChecked();
  await user.click(screen.getByRole("switch", { name: "Linked" }));
  expect(screen.getByRole("radio", { name: "Graphite" })).toBeChecked();

  // G′.6's own Panels and Lines aren't exactly the rule's
  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  await user.click(screen.getByRole("switch", { name: "Linked" }));
  await user.click(screen.getByRole("switch", { name: "Linked" }));
  expect(screen.getByRole("radio", { name: "Custom" })).toBeChecked();
  expect(colorButton("Panels")).toHaveTextContent(
    linkedBase(PLACEHOLDER_PROJECT_THEME.dark.page, "dark").panels.slice(1),
  );
});

// Behavior: text that fails AA names the color and its ratio in an
// announced warning, and Save does nothing until it passes.
test("a failing color is named with its ratio, and Save is blocked until it passes", async () => {
  const user = userEvent.setup();
  renderSection();
  await user.click(screen.getByRole("switch", { name: "Linked" }));
  await setColor(user, "Panels", "#808080");

  expect(alert()).toHaveTextContent(
    /^Color check failedText on Panels is hard to read\. Pick a darker Panels to save\. \(Contrast 3\.9 : 1, needs 4\.5 : 1\.\) \d+ other pairs fail on it too\./,
  );
  expect(screen.queryByText(/Color check passed/)).not.toBeInTheDocument();
  expect(preview().style.getPropertyValue("--color-base-content")).toBe("#FFFFFF");

  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(saveBar()).toBeInTheDocument();
  expect(savedProjectTheme().colors.dark.panels).toBe(PLACEHOLDER_PROJECT_THEME.dark.panels);

  // A failure in the other set says which set it's in
  await user.click(screen.getByRole("radio", { name: "Light" }));
  expect(alert()).toHaveTextContent("In the dark colors, text on Panels is hard to read.");
  await user.click(screen.getByRole("radio", { name: "Dark" }));

  await setColor(user, "Panels", "#1E293B");
  expect(alert()).not.toBeInTheDocument();
  expect(
    screen.getByText("Color check passed. Every color meets WCAG AA in light and dark."),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(saveBar()).toHaveTextContent("Changes saved");
  expect(savedProjectTheme().colors.dark.panels).toBe("#1E293B");
});

// Behavior: a Save turned away only by contrast moves focus to the Theme
// card's warning, which can be off screen, and the save bar says to fix the
// Theme colors. Once the colors pass, the bar lists the changes again, and
// failing again only says why after another Save. With a
// wrong name too, focus goes to the name first, the top of the page.
test("a Save turned away on contrast moves focus to the warning and the bar says why", async () => {
  const user = userEvent.setup();
  renderSection();
  await user.click(screen.getByRole("switch", { name: "Linked" }));
  await setColor(user, "Panels", "#808080");
  expect(saveBar()).not.toHaveTextContent(THEME_SAVE_PROBLEM);

  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(alert()!.parentElement).toHaveFocus();
  expect(saveBar()).toHaveTextContent(THEME_SAVE_PROBLEM);
  expect(screen.getByRole("status")).toHaveTextContent(THEME_SAVE_PROBLEM);

  await setColor(user, "Panels", "#1E293B");
  expect(saveBar()).toHaveTextContent("Unsaved changes · Theme (dark colors)");

  // Failing again without pressing Save doesn't bring the problem back
  await setColor(user, "Panels", "#808080");
  expect(saveBar()).toHaveTextContent("Unsaved changes · Theme (dark colors)");
  expect(saveBar()).not.toHaveTextContent(THEME_SAVE_PROBLEM);

  await user.clear(screen.getByRole("textbox", { name: "Project name" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("textbox", { name: "Project name" })).toHaveFocus();

  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(saveBar()).not.toBeInTheDocument();
});

// Behavior: "Reset to preset" beside the warning puts back colors that pass,
// so a failing edit has a way out besides Discard changes.
test("Reset to preset clears a contrast failure", async () => {
  const user = userEvent.setup();
  renderSection();
  await user.click(screen.getByRole("radio", { name: "Lab green" }));
  await user.click(screen.getByRole("switch", { name: "Linked" }));
  await setColor(user, "Panels", "#808080");
  expect(alert()).toBeInTheDocument();

  await user.click(within(alert()!).getByRole("button", { name: "Reset to preset" }));
  expect(alert()).not.toBeInTheDocument();
  expect(screen.getByRole("radio", { name: "Lab green" })).toBeChecked();
  expect(colorButton("Panels")).toHaveTextContent(
    PLACEHOLDER_PRESET_COLORS["lab-green"].dark.panels.slice(1),
  );
});

// Behavior: "Use the org theme" goes back to the org's colors in both sets.
test("Use the org theme goes back to the org's colors", async () => {
  const user = userEvent.setup();
  renderSection();
  await setColor(user, "Primary", "#1D4ED8");
  await user.click(screen.getByRole("button", { name: "Use the org theme" }));
  expect(screen.getByRole("radio", { name: "Org theme" })).toBeChecked();
  expect(colorButton("Primary")).toHaveTextContent(PLACEHOLDER_ORG_THEME.dark.primary);
  expect(colorButton("Page")).toHaveTextContent(PLACEHOLDER_ORG_THEME.dark.page.slice(1));
  await user.click(screen.getByRole("radio", { name: "Light" }));
  expect(colorButton("Secondary")).toHaveTextContent(PLACEHOLDER_ORG_THEME.light.secondary);
});

// Behavior: Discard puts back the saved theme, and Save keeps the draft for
// the session, so the card opens on it next time.
test("Discard puts the saved theme back, and Save keeps it for the session", async () => {
  const user = userEvent.setup();
  renderSection();
  await setColor(user, "Primary", "#1D4ED8");
  await user.click(screen.getByRole("radio", { name: "Light" }));
  await setColor(user, "Accent", "#0F766E");

  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(saveBar()).not.toBeInTheDocument();
  expect(colorButton("Accent")).toHaveTextContent(PLACEHOLDER_PROJECT_THEME.light.accent);
  await user.click(screen.getByRole("radio", { name: "Dark" }));
  expect(colorButton("Primary")).toHaveTextContent(PLACEHOLDER_PROJECT_THEME.dark.primary);

  await user.click(screen.getByRole("radio", { name: "Lab green" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(saveBar()).toHaveTextContent("Changes saved");
  expect(savedProjectTheme().preset).toBe("lab-green");
  expect(savedProjectTheme().colors).toEqual(PLACEHOLDER_PRESET_COLORS["lab-green"]);
  // Saving doesn't recolor the app or change the person's own theme
  expect(document.documentElement).toHaveAttribute("data-theme", "dark");
});

// Behavior: the card opens on the set the person sees (their own Light or
// Dark choice), and picking a set to edit doesn't change that choice.
test("opens on the person's own theme and never changes it", async () => {
  const user = userEvent.setup();
  document.documentElement.setAttribute("data-theme", "light");
  renderSection();
  expect(screen.getByRole("radio", { name: "Light" })).toBeChecked();
  expect(preview()).toHaveAttribute("data-theme", "light");
  await user.click(screen.getByRole("radio", { name: "Dark" }));
  expect(document.documentElement).toHaveAttribute("data-theme", "light");
});

// Behavior: the tab's one save bar lists the Name card's and the Theme
// card's changes together, and Discard puts both back.
test("one save bar lists the name and theme changes, and Discard puts both back", async () => {
  const user = userEvent.setup();
  renderSection();
  await user.type(screen.getByRole("textbox", { name: "Tagline" }), "!");
  await setColor(user, "Primary", "#1D4ED8");

  expect(screen.getAllByRole("region", { name: "Save changes" })).toHaveLength(1);
  expect(saveBar()).toHaveTextContent("Unsaved changes · Tagline, Theme (dark colors)");

  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(saveBar()).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Tagline" })).toHaveValue(PLACEHOLDER_BRANDING.projectTagline);
  expect(colorButton("Primary")).toHaveTextContent(PLACEHOLDER_PROJECT_THEME.dark.primary);
});

// Behavior: Save is all or nothing. A wrong name keeps the theme unsaved
// too, and a failing theme color keeps the name unsaved, so the bar never
// half-clears. Once both pass, one Save keeps both.
test("Save keeps neither draft while either is wrong, and both once they pass", async () => {
  const user = userEvent.setup();
  renderSection();
  const name = screen.getByRole("textbox", { name: "Project name" });

  await user.clear(name);
  await setColor(user, "Primary", "#1D4ED8");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByText(EMPTY_NAME_ERROR)).toBeInTheDocument();
  expect(savedProjectTheme().colors.dark.primary).toBe(PLACEHOLDER_PROJECT_THEME.dark.primary);
  expect(saveBar()).toHaveTextContent("Project name, Theme (dark colors)");

  await user.type(name, "Core Physics");
  await user.click(screen.getByRole("switch", { name: "Linked" }));
  await setColor(user, "Panels", "#808080");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("heading", { level: 2, name: "Prometheus" })).toBeInTheDocument();
  expect(savedProjectTheme().colors.dark.primary).toBe(PLACEHOLDER_PROJECT_THEME.dark.primary);

  await setColor(user, "Panels", "#1E293B");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(saveBar()).toHaveTextContent("Changes saved");
  expect(screen.getByRole("heading", { level: 2, name: "Core Physics" })).toBeInTheDocument();
  expect(savedProjectTheme().colors.dark.primary).toBe("#1D4ED8");
});

// Behavior: with changes on both cards, leaving asks once, not twice and
// not never (two guards on one page would switch each other off).
test("asks once before leaving with name and theme changes", async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const router = renderSection();

  await user.type(screen.getByRole("textbox", { name: "Tagline" }), "!");
  await setColor(user, "Primary", "#1D4ED8");
  await user.click(screen.getByRole("link", { name: "Jobs" }));
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(router.state.location.pathname).toBe("/project-settings/branding");
});

// Behavior: the tab has exactly one leave guard. Only a theme edit, then only
// a name edit, each asks exactly once. A second useLeaveGuard on the page
// would switch the first off, so one of these would never ask, and React
// Router would warn "A router only supports one blocker at a time".
test("one leave guard: a theme-only and a name-only edit each ask exactly once", async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const warn = vi.spyOn(console, "warn");
  renderSection();

  await setColor(user, "Primary", "#1D4ED8");
  await user.click(screen.getByRole("link", { name: "Jobs" }));
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  await user.click(screen.getByRole("button", { name: "Discard changes" }));

  await user.type(screen.getByRole("textbox", { name: "Tagline" }), "!");
  await user.click(screen.getByRole("link", { name: "Jobs" }));
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));

  expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("one blocker"));
});

// Behavior: leaving with unsaved changes asks first, and staying stays.
// With nothing unsaved, leaving doesn't ask.
test("asks before leaving with unsaved theme changes", async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const router = renderSection();

  await setColor(user, "Primary", "#1D4ED8");
  await user.click(screen.getByRole("link", { name: "Jobs" }));
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  expect(router.state.location.pathname).toBe("/project-settings/branding");

  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  await user.click(screen.getByRole("link", { name: "Jobs" }));
  expect(await screen.findByText("Jobs page")).toBeInTheDocument();
  expect(confirm).toHaveBeenCalledOnce();
  expect(within(document.body).queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
});

// Behavior: a failing Panels offers a color that passes. Applying it is an
// ordinary edit, so the warning goes, Save works, and the saved theme has it.
test("a suggested color applies in one click, the check passes and Save works", async () => {
  const user = userEvent.setup();
  renderSection();
  await user.click(screen.getByRole("switch", { name: "Linked" }));
  await setColor(user, "Panels", "#808080");

  const use = within(alert()!).getByRole("button", { name: /^Use #[0-9A-F]{6} for Panels$/ });
  const suggested = use.textContent!.match(/#[0-9A-F]{6}/)![0];
  await user.click(use);

  expect(alert()).not.toBeInTheDocument();
  // The button that was clicked is gone, so focus lands on the pass line
  expect(screen.getByText("Color check passed. Every color meets WCAG AA in light and dark.")).toHaveFocus();
  expect(colorButton("Panels")).toHaveTextContent(suggested.slice(1));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(saveBar()).toHaveTextContent("Changes saved");
  expect(savedProjectTheme().colors.dark.panels).toBe(suggested);
});

// Behavior: applying one suggestion while another problem is left moves
// focus to the warning, not onto nothing, so the next one is a Tab away.
test("applying a suggestion with problems left moves focus to the warning", async () => {
  const user = userEvent.setup();
  renderSection();
  await user.click(screen.getByRole("switch", { name: "Set Warning myself" }));
  await setColor(user, "Warning", "#5A4300");
  await user.click(screen.getByRole("switch", { name: "Linked" }));
  await setColor(user, "Panels", "#808080");

  await user.click(within(alert()!).getByRole("button", { name: /^Use #[0-9A-F]{6} for Panels$/ }));
  expect(alert()).toHaveTextContent("Warning text");
  expect(alert()!.closest("[tabindex='-1']")).toHaveFocus();
});

// Behavior: an unlocked status color starts as the app's, is checked like
// any other color, blocks Save while it fails, and locking it again goes
// back to the worked-out color and passes.
test("an unlocked status color is checked, blocks Save, and relocks to a passing color", async () => {
  const user = userEvent.setup();
  renderSection();

  await user.click(screen.getByRole("switch", { name: "Set Warning myself" }));
  expect(screen.getByRole("radio", { name: "Custom" })).toBeChecked();
  expect(alert()).not.toBeInTheDocument();
  expect(saveBar()).toHaveTextContent("Theme (dark colors)");

  // Too dark to read on the dark page
  await setColor(user, "Warning", "#5A4300");
  expect(alert()).toHaveTextContent("Warning text on Page is hard to read. Pick a lighter Warning to save.");
  expect(
    within(alert()!).getByRole("button", { name: /^Use #[0-9A-F]{6} for Warning$/ }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(savedProjectTheme().status).toBeUndefined();

  await user.click(screen.getByRole("switch", { name: "Set Warning myself" }));
  expect(alert()).not.toBeInTheDocument();
  expect(colorButton("Warning")).toBeUndefined();
});

// Behavior: a status color set by hand is saved with the theme and comes
// back unlocked; Discard puts it back to locked.
test("a status color set by hand is saved, and Discard drops an unsaved one", async () => {
  const user = userEvent.setup();
  renderSection();
  await user.click(screen.getByRole("switch", { name: "Set Success myself" }));
  await setColor(user, "Success", "#3DDC5A");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(savedProjectTheme().status?.dark?.success).toBe("#3DDC5A");

  await user.click(screen.getByRole("switch", { name: "Set Error myself" }));
  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(screen.getByRole("switch", { name: "Set Error myself" })).not.toBeChecked();
  expect(screen.getByRole("switch", { name: "Set Success myself" })).toBeChecked();
});
