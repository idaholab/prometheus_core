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

/* The top of the sidebar is the project switcher (PPLT-627): it shows the
 * picked project's branding (PPLT-621), name, org and tagline, from the one
 * branding store the settings pages write to, and its menu swaps between
 * Prometheus and ONIQS. ProjectSwitcher.browser.test.tsx covers the logo,
 * the tab icon and how the rail hides the name from sight. */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test } from "vitest";
import { ProjectSwitcher as BrandHeader, PROJECT_SWITCH_NOTE } from "./ProjectSwitcher";
import { resetSessionState } from "@/lib/sessionState";
import { selectProject, setBranding, useProjects } from "./store/branding";

beforeEach(() => {
  document.title = "Prometheus";
});

const switcher = (name = "Prometheus") =>
  screen.getByRole("button", { name: new RegExp(`\\b${name}\\b.*Switch project$`) });
const menu = () => screen.queryByRole("menu", { name: "Projects" });
const item = (name: string) => screen.getByRole("menuitemradio", { name });

// Behavior: with the placeholder branding, the expanded sidebar shows the org,
// the project name and the tagline, and the tab shows the project name.
test("the expanded header shows the placeholder project, org and tagline", () => {
  render(<BrandHeader collapsed={false} />);

  expect(screen.getByRole("button", { name: /\bPrometheus\b.*Switch project$/ })).toBeVisible();
  expect(screen.getByText("Demo Lab")).toBeInTheDocument();
  expect(screen.getByText("Agentic engineering analysis")).toBeInTheDocument();
  expect(document.title).toBe("Prometheus");
});

// Behavior: on the collapsed rail the name stays for screen readers and the
// tagline goes. The browser test checks the name is visually hidden.
test("the collapsed rail keeps the name for screen readers", () => {
  render(<BrandHeader collapsed />);

  expect(screen.getByRole("button", { name: /\bPrometheus\b.*Switch project$/ })).toBeInTheDocument();
  expect(screen.queryByText("Agentic engineering analysis")).not.toBeInTheDocument();
});

// Behavior: when a settings page changes the branding, the header and the tab
// follow it, and an empty tagline is hidden.
test("the header and tab follow setBranding", () => {
  render(<BrandHeader collapsed={false} />);

  act(() =>
    setBranding({
      projectName: "Safety Analysis",
      projectShortName: "SA",
      projectTagline: "",
      orgName: "Example Lab",
    }),
  );

  expect(screen.getByRole("button", { name: /\bSafety Analysis\b.*Switch project$/ })).toBeInTheDocument();
  expect(screen.getByText("Example Lab")).toBeInTheDocument();
  expect(screen.queryByText("Agentic engineering analysis")).not.toBeInTheDocument();
  expect(document.title).toBe("Safety Analysis");
});

// Behavior: leaving the app (the shell unmounts, as on sign-out) puts the
// tab back to the title it had before.
test("unmounting puts the previous tab title back", () => {
  const { unmount } = render(<BrandHeader collapsed={false} />);
  expect(document.title).toBe("Prometheus");

  unmount();
  expect(document.title).toBe("Prometheus");
});

// Behavior: the shared reset between tests puts the header back to the
// placeholder branding, so one test's saved name never shows in the next and
// this file needs no reset of its own.
test("the reset between tests puts the header back to the placeholder branding", () => {
  render(<BrandHeader collapsed={false} />);
  act(() => setBranding({ projectName: "Core Physics" }));
  expect(screen.getByRole("button", { name: /\bCore Physics\b.*Switch project$/ })).toBeVisible();

  act(() => resetSessionState());
  expect(screen.getByRole("button", { name: /\bPrometheus\b.*Switch project$/ })).toBeVisible();
});

// Behavior: clicking the brand block opens the menu with both projects, the
// current one checked, and the note about what switching does.
test("clicking the brand block opens the project menu", async () => {
  const user = userEvent.setup();
  render(<BrandHeader collapsed={false} />);
  expect(switcher()).toHaveAttribute("aria-expanded", "false");

  await user.click(switcher());

  expect(switcher()).toHaveAttribute("aria-expanded", "true");
  expect(within(menu()!).getAllByRole("menuitemradio")).toEqual([item("Prometheus"), item("ONIQS")]);
  expect(item("Prometheus")).toHaveAccessibleDescription("Built-in brand");
  expect(item("ONIQS")).toHaveAccessibleDescription("Placeholder logo");
  expect(item("Prometheus")).toHaveAttribute("aria-checked", "true");
  expect(item("ONIQS")).toHaveAttribute("aria-checked", "false");
  expect(item("Prometheus")).toHaveFocus();
  expect(menu()).toHaveAccessibleDescription(PROJECT_SWITCH_NOTE);
});

// Behavior: picking ONIQS swaps the sidebar's name, tagline and tab title at
// once, closes the menu and puts focus back on the button.
test("picking a project swaps the branding without a reload", async () => {
  const user = userEvent.setup();
  render(<BrandHeader collapsed={false} />);

  await user.click(switcher());
  await user.click(item("ONIQS"));

  expect(menu()).not.toBeInTheDocument();
  expect(switcher("ONIQS")).toHaveFocus();
  expect(screen.queryByText("Agentic engineering analysis")).not.toBeInTheDocument();
  expect(screen.getByText("Demo Lab")).toBeInTheDocument();
  expect(document.title).toBe("ONIQS");

  await user.click(switcher("ONIQS"));
  expect(item("ONIQS")).toHaveAttribute("aria-checked", "true");
  await user.click(item("Prometheus"));
  expect(switcher()).toBeInTheDocument();
  expect(document.title).toBe("Prometheus");
});

// Behavior: the menu works from the keyboard. Arrow Down opens it on the
// picked project, arrows wrap, Home and End jump, Enter picks, and Escape
// closes it with focus back on the button.
test("the menu works from the keyboard", async () => {
  const user = userEvent.setup();
  render(<BrandHeader collapsed={false} />);

  switcher().focus();
  await user.keyboard("{ArrowDown}");
  expect(item("Prometheus")).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  expect(item("ONIQS")).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  expect(item("Prometheus")).toHaveFocus();
  await user.keyboard("{ArrowUp}");
  expect(item("ONIQS")).toHaveFocus();
  await user.keyboard("{Home}");
  expect(item("Prometheus")).toHaveFocus();
  await user.keyboard("{End}");
  expect(item("ONIQS")).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(menu()).not.toBeInTheDocument();
  expect(switcher()).toHaveFocus();

  // Arrow Up opens on the last project, and Enter picks it
  await user.keyboard("{ArrowUp}");
  expect(item("ONIQS")).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(switcher("ONIQS")).toHaveFocus();

  // Enter on the button opens it too, on the picked project; a key the menu
  // doesn't use changes nothing
  await user.keyboard("{Enter}");
  expect(item("ONIQS")).toHaveFocus();
  await user.keyboard("a");
  expect(item("ONIQS")).toHaveFocus();
});

// Behavior: Tab, a click outside, or the button again close the menu, and
// none of them switch projects.
test("Tab, a click outside or the button close the menu", async () => {
  const user = userEvent.setup();
  render(
    <>
      <BrandHeader collapsed={false} />
      <button type="button">Elsewhere</button>
    </>,
  );

  await user.click(switcher());
  await user.keyboard("{Tab}");
  expect(menu()).not.toBeInTheDocument();

  await user.click(switcher());
  await user.click(screen.getByRole("button", { name: "Elsewhere" }));
  expect(menu()).not.toBeInTheDocument();

  await user.click(switcher());
  await user.click(within(menu()!.parentElement!).getByText(PROJECT_SWITCH_NOTE));
  expect(menu()).toBeInTheDocument();
  await user.click(switcher());
  expect(menu()).not.toBeInTheDocument();
  expect(switcher()).toHaveFocus();
});

// Behavior: hovering a project moves the menu's focus to it, as the keys do.
test("hovering a project moves focus to it", async () => {
  const user = userEvent.setup();
  render(<BrandHeader collapsed={false} />);
  await user.click(switcher());
  await user.hover(item("ONIQS"));
  expect(item("ONIQS")).toHaveFocus();
});

// Behavior: each project keeps its own name, and the org's is shared, so a
// save made while ONIQS is picked doesn't change Prometheus.
test("each project keeps its own branding, and the org is shared", () => {
  render(<BrandHeader collapsed={false} />);

  act(() => setBranding({ projectName: "Core Physics", orgName: "Example Lab" }));
  act(() => selectProject("oniqs"));
  expect(switcher("ONIQS")).toBeInTheDocument();
  expect(screen.getByText("Example Lab")).toBeInTheDocument();

  act(() => setBranding({ projectName: "ONIQS QA" }));
  act(() => selectProject("prometheus"));
  expect(switcher("Core Physics")).toBeInTheDocument();
  // Picking the project that's already picked changes nothing
  act(() => selectProject("prometheus"));
  expect(switcher("Core Physics")).toBeInTheDocument();
});

// Behavior: on the collapsed rail, the button keeps the project name as a
// tooltip, and the reset between tests goes back to Prometheus.
test("the collapsed rail's button names the project, and the reset goes back to Prometheus", () => {
  render(<BrandHeader collapsed />);
  act(() => selectProject("oniqs"));
  expect(switcher("ONIQS")).toHaveAttribute("title", "ONIQS");

  act(() => resetSessionState());
  expect(switcher()).toBeInTheDocument();
});

function PickedProject() {
  return <p>{useProjects().projectId}</p>;
}

// Behavior: useProjects follows the switch.
test("useProjects follows the picked project", () => {
  render(<PickedProject />);
  expect(screen.getByText("prometheus")).toBeInTheDocument();
  act(() => selectProject("oniqs"));
  expect(screen.getByText("oniqs")).toBeInTheDocument();
});
