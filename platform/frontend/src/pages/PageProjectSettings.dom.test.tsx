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

/* Project settings: the tab row, the selected tab in the URL, and an empty
 * state on every tab until it has a screen. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test, vi } from "vitest";
import { Header } from "@/features/shell";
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
  open("/project-settings/branding");

  expect(await screen.findByRole("tab", { name: "Branding & customization" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const panel = screen.getByRole("tabpanel", { name: "Branding & customization" });
  expect(panel).toHaveTextContent("Branding & customization isn't here yet");
  expect(panel).toHaveTextContent("This tab will hold the project's name, logo and theme");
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
