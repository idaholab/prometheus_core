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

/* Project settings: the tab row, the selected tab in the URL, an empty state
 * on every tab until it has a screen, and Branding & customization's screen.
 * features/project-settings/BrandingTab.dom.test.tsx covers that screen. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test, vi } from "vitest";
import { Header, ProjectSwitcher } from "@/features/shell";
import { PageProjectSettings } from "./PageProjectSettings.tsx";

// jsdom has no matchMedia; the header's theme picker reads it.
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));

const TAB_LABELS = [
  "Members & roles",
  "Data sources",
  "Agents & policies",
  "Branding & customization",
  "Defaults",
];

function open(url: string) {
  const router = createMemoryRouter(
    [
      {
        path: "/project-settings/:tab?",
        element: (
          <>
            <Header title="Project settings" onLogout={() => {}} />
            <ProjectSwitcher collapsed={false} />
            <PageProjectSettings />
          </>
        ),
      },
    ],
    { initialEntries: [url] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

const tab = (name: string) => screen.getByRole("tab", { name });

// Behavior: opening Project settings with no tab in the URL lands on the
// first tab, Members & roles, and puts it in the URL. The header names the page.
test("opens on Members & roles and puts it in the URL", async () => {
  const router = open("/project-settings");

  expect(await screen.findByRole("tab", { name: "Members & roles" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(router.state.location.pathname).toBe("/project-settings/members");
  expect(screen.getByRole("heading", { level: 1, name: "Project settings" })).toBeInTheDocument();
  expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(TAB_LABELS);
});

// Behavior: a link to a tab opens that tab, and its panel says the tab has no
// screen yet and what it will hold.
test("a link to a tab opens it, with an empty state that says what it will hold", async () => {
  open("/project-settings/data-sources");

  expect(await screen.findByRole("tab", { name: "Data sources" })).toHaveAttribute("aria-selected", "true");
  const panel = screen.getByRole("tabpanel", { name: "Data sources" });
  expect(panel).toHaveTextContent("Data sources isn't here yet");
  expect(panel).toHaveTextContent("This tab will hold the data sources this project reads from");
});

// Behavior: Branding & customization has its screen: the Name, Logo and Theme
// cards, filled from the project's current branding, with On this page beside them.
test("Branding & customization shows the project's name and logo cards", async () => {
  open("/project-settings/branding");

  const panel = await screen.findByRole("tabpanel", { name: "Branding & customization" });
  expect(within(panel).getByRole("heading", { level: 2, name: "Name" })).toBeInTheDocument();
  expect(within(panel).getByLabelText("Project name")).toHaveValue("Prometheus");
  expect(within(panel).getByRole("heading", { level: 2, name: "Logo" })).toBeInTheDocument();
  expect(within(panel).getByRole("navigation", { name: "On this page" })).toBeInTheDocument();
  expect(panel).not.toHaveTextContent("isn't here yet");

  // The fields work (PPLT-620): typing shows the save bar, and Discard puts it back.
  // features/project-settings/ProjectBrandingTab.dom.test.tsx covers the rest.
  expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
  await userEvent.type(within(panel).getByLabelText("Tagline"), "!");
  expect(screen.getByRole("region", { name: "Save changes" })).toHaveTextContent("Unsaved changes · Tagline");
  await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
});

// Behavior: switching projects with unsaved Branding edits asks first, as
// leaving the page does. Staying keeps the edits; switching starts the tab
// from the new project's saved branding, so its Save can't write the old
// project's values into the new one (PPLT-627).
test("switching projects with unsaved Branding edits asks, and the tab follows the switch", async () => {
  const user = userEvent.setup();
  open("/project-settings/branding");
  const panel = await screen.findByRole("tabpanel", { name: "Branding & customization" });
  const picked = () => screen.getByRole("button", { name: /Switch project$/ });
  const switchTo = async (name: string) => {
    await user.click(picked());
    await user.click(screen.getByRole("menuitemradio", { name }));
  };
  await user.type(within(panel).getByLabelText("Tagline"), "!");

  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  await switchTo("ONIQS");
  expect(confirm).toHaveBeenCalledWith("You have unsaved changes. Switch projects and lose them?");
  expect(picked()).toHaveAccessibleName(/\bPrometheus\b/);
  expect(within(panel).getByLabelText("Project name")).toHaveValue("Prometheus");
  expect(screen.getByRole("region", { name: "Save changes" })).toHaveTextContent("Tagline");

  confirm.mockReturnValue(true);
  await switchTo("ONIQS");
  await vi.waitFor(() => expect(picked()).toHaveAccessibleName(/\bONIQS\b/));
  expect(within(panel).getByLabelText("Project name")).toHaveValue("ONIQS");
  expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();

  // With nothing unsaved, a switch doesn't ask
  confirm.mockClear();
  await switchTo("Prometheus");
  await vi.waitFor(() => expect(picked()).toHaveAccessibleName(/\bPrometheus\b/));
  expect(confirm).not.toHaveBeenCalled();
  confirm.mockRestore();
});

// Behavior: a tab the page doesn't know goes to the first tab instead of an
// empty page.
test("an unknown tab goes to the first tab", async () => {
  const router = open("/project-settings/nope");

  expect(await screen.findByRole("tab", { name: "Members & roles" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(router.state.location.pathname).toBe("/project-settings/members");
});

// Behavior: clicking a tab, or moving along the row with the arrow keys,
// shows that tab and updates the URL without adding Back history.
test("clicking a tab or arrowing to it changes the URL and the panel", async () => {
  const user = userEvent.setup();
  const router = open("/project-settings/members");
  await screen.findByRole("tab", { name: "Members & roles" });

  await user.click(tab("Data sources"));
  expect(router.state.location.pathname).toBe("/project-settings/data-sources");
  expect(router.state.historyAction).toBe("REPLACE");
  expect(screen.getByRole("tabpanel", { name: "Data sources" })).toHaveTextContent(
    "Data sources isn't here yet",
  );

  await user.keyboard("{ArrowRight}");
  expect(router.state.location.pathname).toBe("/project-settings/agents");
  expect(tab("Agents & policies")).toHaveFocus();

  await user.keyboard("{End}");
  expect(router.state.location.pathname).toBe("/project-settings/defaults");
  expect(screen.getByRole("tabpanel", { name: "Defaults" })).toHaveTextContent(
    "This tab will hold the starting values",
  );
});
