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

/* Project settings › Branding & customization (PPLT-617): the Name and Logo
 * cards with the project's branding, the sidebar header preview, On this page
 * and the save bar, drawn from props. ProjectBrandingTab.dom.test.tsx covers
 * editing them (PPLT-620). */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import type { Branding } from "@/features/shell";
import {
  ADVANCED_PREVIEW_LABEL,
  ADVANCED_PREVIEW_NOTE,
  BRANDING_NOT_STORED_NOTE,
  PLACEHOLDER_PREVIEW_JOB,
  PLACEHOLDER_PROJECT_THEME,
  PLACEHOLDER_THEME_PRESETS,
} from "@/features/branding";
import { BrandingTab } from "./BrandingTab";

const BRANDING: Branding = {
  projectName: "Prometheus",
  projectShortName: "P",
  projectTagline: "Agentic engineering analysis",
  projectLogoUrl: null,
  orgName: "Demo Lab",
  orgLogoUrl: null,
};

/** The Theme card's props: the placeholder project theme, passing. */
const THEME = {
  presets: PLACEHOLDER_THEME_PRESETS,
  preset: "custom",
  mode: "dark" as const,
  colors: PLACEHOLDER_PROJECT_THEME.dark,
  linked: true,
  previewJob: PLACEHOLDER_PREVIEW_JOB,
  problems: [],
  onPresetChange: () => {},
  onModeChange: () => {},
  onColorChange: () => {},
  onLinkedChange: () => {},
  onResetToPreset: () => {},
  onUseOrgTheme: () => {},
};

beforeEach(() => {
  // OnThisPage reads it when a link is clicked; jsdom has none
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
});

function renderTab(branding: Partial<Branding> = {}, changedFields: string[] = []) {
  const handlers = {
    onChange: vi.fn(),
    onLogoFile: vi.fn(),
    onUseOrgLogo: vi.fn(),
    onDiscard: vi.fn(),
    onSave: vi.fn(),
  };
  render(
    <BrandingTab
      branding={{ ...BRANDING, ...branding }}
      errors={{}}
      theme={THEME}
      changedFields={changedFields}
      {...handlers}
    />,
  );
  return handlers;
}

const card = (name: string) => screen.getByRole("region", { name });

// Behavior: the Name card shows the project name, short name and tagline in
// labeled fields, and the short name and tagline hints are read with their field.
test("the Name card shows the three fields with their hints", () => {
  renderTab();
  const name = card("Name");

  expect(name).toHaveTextContent(
    "Shown at the top of the sidebar and in the browser tab, inside this project.",
  );
  expect(within(name).getByRole("textbox", { name: "Project name" })).toHaveValue("Prometheus");
  expect(within(name).getByRole("textbox", { name: "Project name" })).not.toHaveAttribute("aria-describedby");
  expect(within(name).getByRole("textbox", { name: "Short name" })).toHaveValue("P");
  expect(within(name).getByRole("textbox", { name: "Short name" })).toHaveAccessibleDescription(
    "Up to 6 characters. Used where space is tight: the collapsed rail and the browser tab.",
  );
  expect(within(name).getByRole("textbox", { name: "Tagline" })).toHaveValue("Agentic engineering analysis");
  expect(within(name).getByRole("textbox", { name: "Tagline" })).toHaveAccessibleDescription(
    "One line under the name in the sidebar. Leave empty to hide it.",
  );
});

// Behavior: the preview is the sidebar header for this branding: logo, org,
// name and tagline. It adds no heading to the settings page.
test("the preview shows the sidebar header without adding a heading", () => {
  renderTab();
  const name = card("Name");
  const preview = within(name).getByRole("figure");
  expect(preview).toHaveTextContent(/^Preview/);

  expect(preview).toHaveTextContent("Demo Lab");
  expect(preview).toHaveTextContent("Prometheus");
  expect(preview).toHaveTextContent("Agentic engineering analysis");
  expect(within(preview).queryByRole("heading")).not.toBeInTheDocument();
});

// Behavior: the Logo card shows the project's initials when there's no logo,
// the upload area, and "Use the org logo".
test("the Logo card shows the current logo, the upload area and Use the org logo", () => {
  renderTab();
  const logo = card("Logo");

  expect(logo).toHaveTextContent("Replaces the org logo inside this project.");
  expect(within(logo).getByRole("img", { name: "Prometheus" })).toHaveTextContent("P");
  expect(within(logo).getByRole("button", { name: "Upload" })).toHaveAccessibleDescription(
    "or drop an SVG or PNG Square, at least 64 × 64. Shown at 32 px in the sidebar.",
  );
  expect(within(logo).getByRole("button", { name: "Use the org logo" })).toBeInTheDocument();
});

// Behavior: the current logo is the project's own, else the org's.
test("the current logo is the project's, else the org's", () => {
  renderTab({ projectLogoUrl: "/project.svg", orgLogoUrl: "/org.svg" });
  expect(within(card("Logo")).getByRole("img", { name: "Prometheus" })).toHaveAttribute(
    "src",
    "/project.svg",
  );
});

test("without a project logo, the current logo is the org's", () => {
  renderTab({ orgLogoUrl: "/org.svg" });
  expect(within(card("Logo")).getByRole("img", { name: "Prometheus" })).toHaveAttribute("src", "/org.svg");
});

// Behavior: a chosen SVG goes to the page, and so does "Use the org logo".
test("a chosen logo and Use the org logo reach the page", async () => {
  const user = userEvent.setup();
  const { onLogoFile, onUseOrgLogo } = renderTab();
  const svg = new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" });

  await user.upload(screen.getByLabelText("Choose a file"), svg);
  expect(onLogoFile).toHaveBeenCalledWith(svg);

  await user.click(screen.getByRole("button", { name: "Use the org logo" }));
  expect(onUseOrgLogo).toHaveBeenCalledOnce();
});

// Behavior: On this page lists Name, Logo and Theme, each linking to its card.
test("On this page lists Name, Logo and Theme and links to each card", () => {
  renderTab();
  const links = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");

  expect(links.map((link) => link.textContent)).toEqual(["Name", "Logo", "Theme"]);
  for (const link of links) {
    const target = document.getElementById(link.getAttribute("href")!.slice(1));
    expect(target).toBe(card(link.textContent!));
  }
});

// Behavior: nothing has changed, so the save bar isn't showing.
test("the save bar is inactive", () => {
  renderTab();
  expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("");
});

// Behavior: once the page passes changed fields (PPLT-620), the bar shows
// them at the bottom of the tab and its buttons reach the page.
test("the save bar shows the changed fields and passes on Discard and Save", async () => {
  const user = userEvent.setup();
  const { onDiscard, onSave } = renderTab({}, ["Logo"]);

  expect(screen.getByRole("region", { name: "Save changes" })).toHaveTextContent("Unsaved changes · Logo");
  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(onDiscard).toHaveBeenCalledOnce();
  expect(onSave).toHaveBeenCalledOnce();
});

test("says saved branding is kept in this browser only, where it can be, until the server stores it", () => {
  renderTab();
  expect(screen.getByText(BRANDING_NOT_STORED_NOTE)).toBeInTheDocument();
});

// Behavior: the tab says it's an advanced preview, ahead of what the
// project switcher needs, and where to switch projects (PPLT-627).
test("is labeled an advanced preview, and says where to switch projects", () => {
  renderTab();
  expect(screen.getByText(ADVANCED_PREVIEW_LABEL)).toBeInTheDocument();
  expect(screen.getByText(ADVANCED_PREVIEW_NOTE)).toBeInTheDocument();
});
