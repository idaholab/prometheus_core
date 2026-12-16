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

/* Org settings › Branding & customization (Figma F′.4): what each card shows
 * from its props, and that each control reports to its prop. Making the
 * controls change anything is OrgBrandingTab's (OrgBrandingTab.dom.test.tsx). */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { ADVANCED_PREVIEW_LABEL, ADVANCED_PREVIEW_NOTE, BRANDING_NOT_STORED_NOTE } from "@/features/branding";
import { OrgBranding, type OrgBrandingProps } from "./OrgBranding";
import { ORG_BRANDING_PLACEHOLDER, type OrgBrandingContent } from "./orgBrandingPlaceholders";

/** The placeholder content with the branding store's placeholder org name. */
const CONTENT: OrgBrandingContent = { ...ORG_BRANDING_PLACEHOLDER, name: "Demo Lab" };

function renderBranding(props: Partial<OrgBrandingProps> = {}) {
  const handlers = {
    onNameChange: vi.fn(),
    onLogoFile: vi.fn(),
    onUseDefaultLogo: vi.fn(),
    onPresetChange: vi.fn(),
    onDiscard: vi.fn(),
    onSave: vi.fn(),
  };
  render(<OrgBranding content={CONTENT} changedFields={[]} {...handlers} {...props} />);
  return handlers;
}

const card = (name: string) => screen.getByRole("region", { name });

// Behavior: the three cards show, in order, each with its title and help text.
test("shows the Org name, Org logo and Default theme cards in order", () => {
  renderBranding();

  expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
    "Org name",
    "Org logo",
    "Default theme",
  ]);
  expect(card("Org name")).toHaveTextContent(/Shown on sign-in, in emails and in the org switcher\./);
  expect(card("Org logo")).toHaveTextContent(/Used on sign-in and in every project/);
  expect(card("Default theme")).toHaveTextContent(/What projects start with\./);
  expect(card("Default theme")).toHaveTextContent(
    "Custom… opens the same color editor as a project, for the org default.",
  );
});

// Behavior: the Name field is labeled "Name" and holds the org's name, and an
// edit goes to onNameChange.
test("the Name field shows the org name and reports an edit", () => {
  const { onNameChange } = renderBranding();
  const name = within(card("Org name")).getByRole("textbox", { name: "Name" });

  expect(name).toHaveValue("Demo Lab");
  fireEvent.change(name, { target: { value: "Demo Lab West" } });
  expect(onNameChange).toHaveBeenCalledWith("Demo Lab West");
});

// Behavior: the logo card shows the current logo (the Prometheus logo without
// one of the org's own), the upload area, and "Use the Prometheus logo", which reports a click.
test("the logo card shows the current logo, the upload area and the default logo action", async () => {
  const user = userEvent.setup();
  const { onUseDefaultLogo, onLogoFile } = renderBranding();
  const logo = card("Org logo");

  expect(within(logo).getByRole("img", { name: "Prometheus logo" })).toBeInTheDocument();
  expect(within(logo).getByRole("button", { name: "Upload" })).toHaveAccessibleDescription(
    "or drop an SVG or PNG Square, at least 64 × 64. Shown at 32 px in the sidebar.",
  );

  const file = new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" });
  await user.upload(screen.getByLabelText("Choose a file"), file);
  expect(onLogoFile).toHaveBeenCalledWith(file);

  await user.click(within(logo).getByRole("button", { name: "Use the Prometheus logo" }));
  expect(onUseDefaultLogo).toHaveBeenCalledOnce();
});

// Behavior: with a logo of its own, the org's logo shows instead of initials.
test("shows the org's own logo when it has one", () => {
  renderBranding({ content: { ...CONTENT, logoUrl: "/logo.png" } });
  expect(within(card("Org logo")).getByRole("img", { name: "Demo Lab" })).toHaveAttribute("src", "/logo.png");
});

// Behavior: the preset row lists the four presets with the org's one picked,
// and a pick goes to onPresetChange.
test("the preset row shows the presets, the default picked, and reports a pick", async () => {
  const user = userEvent.setup();
  const { onPresetChange } = renderBranding();
  const presets = within(card("Default theme")).getByRole("radiogroup", { name: "Preset" });

  expect(
    within(presets)
      .getAllByRole("radio")
      .map((r) => r.closest("label")!.textContent),
  ).toEqual(["Prometheus (default)", "Graphite", "Lab green", "Custom…"]);
  expect(within(presets).getByRole("radio", { name: "Prometheus (default)" })).toBeChecked();
  expect(within(presets).getByRole("radio", { name: "Custom…" })).toBeEnabled();
  // The color editor opens only for Custom…
  expect(within(card("Default theme")).queryByRole("radiogroup", { name: "Colors for" })).toBeNull();

  await user.click(within(presets).getByRole("radio", { name: "Graphite" }));
  expect(onPresetChange).toHaveBeenCalledWith("graphite");
});

// Behavior: without an error the name field isn't marked invalid. With one,
// the message shows under it in an alert, and the field is marked invalid and
// described by the message.
test("an error on the name shows under the field and marks it invalid", () => {
  renderBranding();
  let name = within(card("Org name")).getByRole("textbox", { name: "Name" });
  expect(name).not.toHaveAttribute("aria-invalid");
  expect(name).not.toHaveAccessibleDescription();
  expect(within(card("Org name")).queryByRole("alert")).toBeNull();
  cleanup();

  renderBranding({ nameError: "Enter the org's name." });
  name = within(card("Org name")).getByRole("textbox", { name: "Name" });
  expect(name).toHaveAttribute("aria-invalid", "true");
  expect(name).toHaveAccessibleDescription("Enter the org's name.");
  expect(within(card("Org name")).getByRole("alert")).toHaveTextContent("Enter the org's name.");
});

// Behavior: On this page lists the three cards and links to each.
test("On this page lists and links to each card", () => {
  renderBranding();
  const nav = screen.getByRole("navigation", { name: "On this page" });

  for (const name of ["Org name", "Org logo", "Default theme"]) {
    const link = within(nav).getByRole("link", { name });
    expect(document.getElementById(link.getAttribute("href")!.slice(1))).toBe(card(name));
  }
});

// Behavior: with nothing changed the save bar stays hidden. Org settings 3/3
// (PPLT-618) gives it changes.
test("the save bar is hidden while nothing has changed", () => {
  renderBranding();
  expect(screen.queryByRole("region", { name: "Save changes" })).not.toBeInTheDocument();
});

// Behavior: once a field has changed, the save bar shows that field's name
// and reports Discard changes and Save.
test("the save bar shows the changed field and reports Discard changes and Save", async () => {
  const user = userEvent.setup();
  const { onDiscard, onSave } = renderBranding({ changedFields: ["Org logo"] });

  expect(screen.getByRole("region", { name: "Save changes" })).toHaveTextContent(
    "Unsaved changes · Org logo",
  );
  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(onDiscard).toHaveBeenCalledOnce();
  expect(onSave).toHaveBeenCalledOnce();
});

test("says saved branding is kept in this browser only, where it can be, until the server stores it", () => {
  renderBranding();
  expect(screen.getByText(BRANDING_NOT_STORED_NOTE)).toBeInTheDocument();
});

// Behavior: the tab says it's an advanced preview, ahead of what the
// project switcher needs, and where to switch projects (PPLT-627).
test("is labeled an advanced preview, and says where to switch projects", () => {
  renderBranding();
  expect(screen.getByText(ADVANCED_PREVIEW_LABEL)).toBeInTheDocument();
  expect(screen.getByText(ADVANCED_PREVIEW_NOTE)).toBeInTheDocument();
});
