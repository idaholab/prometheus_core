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

/* The project Theme card (Figma G′.6) from its props: what it shows, that
 * the preview is painted in the project's colors, and that each control
 * reports through its prop. ProjectBrandingTab.theme.dom.test.tsx covers what the
 * controls do. */
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { brandTextColors } from "./contrast.ts";
import {
  ACCENT_HELP,
  SECONDARY_HELP,
  THEME_APPLIES_NOTE,
  ThemeCard,
  ThemeEditor,
  type ThemeCardProps,
} from "./ThemeCard.tsx";
import {
  PLACEHOLDER_PREVIEW_JOB,
  PLACEHOLDER_PROJECT_THEME,
  PLACEHOLDER_THEME_PRESETS,
} from "./themePlaceholders.ts";

const preview = () => screen.getByTestId("theme-preview");
const colorButton = (label: string) =>
  screen.getAllByRole("button").find((button) => button.textContent?.startsWith(label))!;

function renderCard(props: Partial<ThemeCardProps> = {}) {
  const handlers = {
    onPresetChange: vi.fn(),
    onModeChange: vi.fn(),
    onColorChange: vi.fn(),
    onLinkedChange: vi.fn(),
    onResetToPreset: vi.fn(),
    onUseOrgTheme: vi.fn(),
  };
  render(
    <ThemeCard
      id="branding-theme"
      presets={PLACEHOLDER_THEME_PRESETS}
      preset="custom"
      mode="dark"
      colors={PLACEHOLDER_PROJECT_THEME.dark}
      linked
      previewJob={PLACEHOLDER_PREVIEW_JOB}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

// Behavior: the card shows every part of G′.6's Theme card, with the
// colors it's given.
test("shows the Theme card's parts with the colors it's given", () => {
  renderCard();
  const card = screen.getByRole("region", { name: "Theme" });
  expect(card).toHaveAttribute("id", "branding-theme");
  expect(card).toHaveTextContent("The colors for this project. It starts from the org theme");

  const presets = screen.getByRole("radiogroup", { name: "Preset" });
  expect(
    within(presets)
      .getAllByRole("radio")
      .map((radio) => radio.parentElement!.textContent),
  ).toEqual(["Org theme", "Graphite", "Lab green", "Custom"]);
  expect(within(presets).getByRole("radio", { name: "Custom" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
  expect(card).toHaveTextContent("Light and dark each get their own set.");

  expect(screen.getByRole("heading", { level: 3, name: "Brand" })).toBeInTheDocument();
  expect(colorButton("Primary")).toHaveTextContent("#0E7490");
  expect(colorButton("Primary")).toHaveAccessibleDescription(
    "Buttons, links, selection. Text on it is set for you.",
  );
  expect(colorButton("Secondary")).toHaveTextContent("#F59E0B");
  expect(colorButton("Accent")).toHaveTextContent("#164E63");

  expect(screen.getByRole("heading", { level: 3, name: "Surface" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 4, name: "Base colors" })).toBeInTheDocument();
  expect(colorButton("Page")).toHaveTextContent("0B1416");
  expect(colorButton("Panels")).toHaveTextContent("081012");
  expect(colorButton("Lines")).toHaveTextContent("050B0C");
  expect(card).toHaveTextContent("Turn off Linked to set all three.");

  expect(screen.getByTestId("status-dots").children).toHaveLength(4);
  expect(card).toHaveTextContent("Status colors are fixed");
  expect(card).toHaveTextContent("Success, warning, error and info keep their meaning everywhere");

  expect(screen.getByRole("heading", { level: 3, name: "Preview" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Use the org theme" })).toBeInTheDocument();
});

// Behavior: the preview is one image to assistive tech, its sample card and
// buttons are inert, and it's painted in the colors given for the mode
// shown, with readable text worked out on each.
test("the preview is a labeled image in the project's colors", () => {
  renderCard();
  expect(
    screen.getByRole("img", {
      name: "Preview of the dark colors: a job card and the Primary, Secondary and Outline buttons",
    }),
  ).toBeInTheDocument();
  const stage = preview();
  expect(stage).toHaveAttribute("inert");
  expect(stage).toHaveAttribute("data-theme", "dark");
  expect(stage.style.getPropertyValue("--color-base-100")).toBe("#0B1416");
  expect(stage.style.getPropertyValue("--color-base-200")).toBe("#081012");
  expect(stage.style.getPropertyValue("--color-base-300")).toBe("#050B0C");
  expect(stage.style.getPropertyValue("--color-base-content")).toBe("#FFFFFF");
  expect(stage.style.getPropertyValue("--color-primary")).toBe("#0E7490");
  expect(stage.style.getPropertyValue("--color-primary-content")).toBe("#FFFFFF");
  expect(stage.style.getPropertyValue("--color-secondary")).toBe("#F59E0B");
  expect(stage.style.getPropertyValue("--color-secondary-content")).toBe("#000000");
  expect(stage.style.getPropertyValue("--color-accent")).toBe("#164E63");
  expect(stage.style.getPropertyValue("--color-accent-content")).toBe("#FFFFFF");
  // Primary and Secondary as text are worked out to read on Page and Panels
  const brandText = brandTextColors(PLACEHOLDER_PROJECT_THEME.dark, "dark");
  expect(stage.style.getPropertyValue("--color-primary-text")).toBe(brandText.primary);
  expect(stage.style.getPropertyValue("--color-primary-mark")).toBe(brandText.primary);
  expect(stage.style.getPropertyValue("--color-secondary-text")).toBe(brandText.secondary);
  expect(stage.style.getPropertyValue("--color-secondary-mark")).toBe(brandText.secondary);

  expect(within(stage).getByText(PLACEHOLDER_PREVIEW_JOB.id)).toBeInTheDocument();
  expect(within(stage).getByText(PLACEHOLDER_PREVIEW_JOB.title)).toBeInTheDocument();
  expect(within(stage).getByTestId("step-bar").children).toHaveLength(4);
  for (const name of ["Primary", "Secondary", "Outline"])
    expect(within(stage).getByText(name, { selector: "button" })).toBeInTheDocument();

  // jsdom doesn't apply inert, so a direct click reaches the sample card,
  // which does nothing: the card stays as it was.
  const sample = within(stage).getByText(PLACEHOLDER_PREVIEW_JOB.title).closest("button")!;
  fireEvent.click(sample);
  expect(sample).toHaveAttribute("data-state", "selected");
});

// Behavior: Secondary and Accent each say what they color, as Primary does.
test("Secondary and Accent have help text, like Primary", () => {
  renderCard();
  expect(screen.getByText(SECONDARY_HELP)).toBeInTheDocument();
  expect(screen.getByText(ACCENT_HELP)).toBeInTheDocument();
});

// Behavior: the card says the preview is where saved colors show, so a Save
// that doesn't recolor the app isn't a surprise.
test("says the preview shows how saved colors will look", () => {
  renderCard();
  expect(screen.getByText(THEME_APPLIES_NOTE)).toBeInTheDocument();
});

// Behavior: with no contrast problems the pass line shows and there's no warning.
test("shows the pass line when nothing fails", () => {
  renderCard();
  expect(screen.getByText("Text passes WCAG AA on every surface and button")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

// Behavior: with problems, a warning lists each one and the pass line goes.
test("lists each contrast problem in an announced warning", () => {
  renderCard({ contrastProblems: ["Text on Panels is 3.9 : 1.", "Text on Lines is 2.1 : 1."] });
  const alert = screen.getByRole("alert");
  expect(within(alert).getByText("Text on Panels is 3.9 : 1.")).toBeInTheDocument();
  expect(within(alert).getByText("Text on Lines is 2.1 : 1.")).toBeInTheDocument();
  expect(screen.queryByText(/Text passes WCAG AA/)).not.toBeInTheDocument();
});

// Behavior: the warning offers "Reset to preset", a way back to colors that pass.
test("the warning offers Reset to preset", async () => {
  const user = userEvent.setup();
  const props = renderCard({ contrastProblems: ["Text on Panels is hard to read."] });
  await user.click(within(screen.getByRole("alert")).getByRole("button", { name: "Reset to preset" }));
  expect(props.onResetToPreset).toHaveBeenCalled();
});

// Behavior: Linked off makes Panels and Lines editable, on locks them.
test("Panels and Lines are disabled only while Linked is on", () => {
  renderCard({ linked: false });
  expect(screen.getByRole("switch", { name: "Linked" })).not.toBeChecked();
  expect(colorButton("Panels")).toBeEnabled();
  expect(colorButton("Lines")).toBeEnabled();
});

// Behavior: each control reports to the page through its prop.
test("reports each change through its prop", async () => {
  const user = userEvent.setup();
  const props = renderCard({ linked: false });

  await user.click(screen.getByRole("radio", { name: "Lab green" }));
  expect(props.onPresetChange).toHaveBeenCalledWith("lab-green");
  await user.click(screen.getByRole("radio", { name: "Light" }));
  expect(props.onModeChange).toHaveBeenCalledWith("light");
  await user.click(screen.getByRole("switch", { name: "Linked" }));
  expect(props.onLinkedChange).toHaveBeenCalledWith(true);
  await user.click(screen.getByRole("button", { name: "Use the org theme" }));
  expect(props.onUseOrgTheme).toHaveBeenCalled();

  for (const [label, key] of [
    ["Primary", "primary"],
    ["Secondary", "secondary"],
    ["Accent", "accent"],
    ["Page", "page"],
    ["Panels", "panels"],
    ["Lines", "lines"],
  ] as const) {
    await user.click(colorButton(label));
    const hex = screen.getByRole("textbox", { name: "Hex value" });
    await user.clear(hex);
    await user.type(hex, "#222222");
    expect(props.onColorChange).toHaveBeenLastCalledWith(key, "#222222");
    await user.keyboard("{Escape}");
  }
});

// Behavior: the editor on its own, for a page with its own preset row, can
// leave its preset row out and still has every other control.
test("the editor can leave out its preset row", () => {
  render(
    <ThemeEditor
      presets={PLACEHOLDER_THEME_PRESETS}
      preset="custom"
      onPresetChange={vi.fn()}
      mode="dark"
      onModeChange={vi.fn()}
      colors={PLACEHOLDER_PROJECT_THEME.dark}
      onColorChange={vi.fn()}
      linked
      onLinkedChange={vi.fn()}
      previewJob={PLACEHOLDER_PREVIEW_JOB}
      onResetToPreset={vi.fn()}
      showPresets={false}
    />,
  );
  expect(screen.queryByRole("radiogroup", { name: "Preset" })).not.toBeInTheDocument();
  expect(screen.getByRole("radiogroup", { name: "Colors for" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Use the org theme" })).not.toBeInTheDocument();
});
