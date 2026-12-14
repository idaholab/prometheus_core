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

/* The app's main screens, which screens.spec.ts opens and a11y.spec.ts scans,
 * so both cover the same list. Each is recognized by a part of its layout that
 * no other screen has; see screens.spec.ts for why. */
import { expect, type Locator, type Page } from "@playwright/test";
import { E2E_ADMIN } from "./global-setup";

export interface Screen {
  /** The screen's link in the sidebar. */
  link: string;
  /** The screen's own address. */
  path: string;
  /** The page title in the header. */
  title: string;
  /** Something inside the screen that only that screen shows. */
  content: (main: Locator) => Locator;
  /** How long to wait for `content`, when the screen loads its data slower than the default allows. */
  contentTimeout?: number;
}

export const SCREENS: Screen[] = [
  {
    link: "Agent Registry",
    path: "/agent-registry",
    title: "Agent Registry",
    content: (main) => main.getByRole("region", { name: "Agents" }),
  },
  {
    link: "Workflows",
    path: "/workflows",
    title: "Workflow Console",
    // The loaded plan of the one template the e2e stub client-agent serves, so no template
    // request is still in flight when the test moves on.
    content: (main) => main.getByRole("button", { name: "Approve & Execute Pipeline" }),
    contentTimeout: 15_000,
  },
  {
    link: "Approval Queue",
    path: "/approval-queue",
    title: "Human-in-the-Loop Checkpoint Console",
    content: (main) => main.getByRole("region", { name: "Checkpoint queue" }),
  },
  {
    link: "Artifacts",
    path: "/artifacts",
    title: "Artifacts",
    content: (main) => main.getByRole("region", { name: "Artifacts", exact: true }),
  },
  {
    link: "Project Management",
    path: "/project-management",
    title: "Access Control & Team Hub",
    content: (main) => main.getByRole("table", { name: "Team members" }),
  },
  {
    link: "Data Management",
    path: "/data-management",
    title: "Data Sources & Artifact Persistence",
    content: (main) => main.getByRole("table", { name: "Generated artifacts" }),
  },
  {
    link: "Jobs Console",
    path: "/jobs-console",
    title: "Jobs Console",
    content: (main) => main.getByRole("region", { name: "Jobs", exact: true }),
  },
  {
    link: "Project settings",
    // The page puts its first tab in the URL
    path: "/project-settings/members",
    title: "Project settings",
    content: (main) => main.getByRole("tablist", { name: "Project settings" }),
  },
  {
    link: "Org settings",
    // The bare path goes to the default tab's own address
    path: "/org-settings/members",
    title: "Org settings",
    // Real data from the backend: the admin every test signs in as
    content: (main) => main.getByRole("cell", { name: E2E_ADMIN.username, exact: true }),
  },
  {
    // Last, so the loop also comes back to Home after leaving it
    link: "Home",
    path: "/",
    title: "Home",
    content: (main) => main.getByRole("textbox", { name: "Message" }),
  },
];

/** Checks the app is showing `screen`: its address, its sidebar link marked
 * current, its title in the header, and its own content. */
export async function expectScreen(page: Page, screen: Screen) {
  const what = `the ${screen.link} screen`;
  await expect(page, what).toHaveURL(screen.path);
  await expect(page.getByRole("link", { name: screen.link, exact: true }), what).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("heading", { level: 1 }), what).toHaveText(screen.title);
  await expect(screen.content(page.getByRole("main")), what).toBeVisible({ timeout: screen.contentTimeout });
}
