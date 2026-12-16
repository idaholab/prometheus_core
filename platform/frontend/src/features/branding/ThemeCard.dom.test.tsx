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
import type { ThemeProblem } from "./themeCheck.ts";
import { workedOutColors } from "./themeColors.ts";
import {
  ACCENT_HELP,
  NO_SUGGESTION_NOTE,
  SECONDARY_HELP,
  STATUS_LOCKED_NOTE,
  COLOR_CHECK_FAILED,
  STATUS_BLOCKED_NOTE,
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

const preview = () => screen.getByRole("img", { name: /^Preview of the/ }).firstElementChild as HTMLElement;
const colorButton = (label: string) =>
  screen.getAllByRole("button").find((button) => button.textContent?.startsWith(label))!;

function renderCard(props: Partial<ThemeCardProps> = {}) {
  const handlers = {
    onPresetChange: vi.fn(),
    onModeChange: vi.fn(),
    onColorChange: vi.fn(),
    onLinkedChange: vi.fn(),
    onStatusLockChange: vi.fn(),
    onStatusChange: vi.fn(),
    onApplySuggestion: vi.fn(),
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

  expect(screen.getByRole("heading", { level: 4, name: "Status colors" })).toBeInTheDocument();
  // Each one locked, with its worked-out color and a switch to set it by hand
  for (const tone of ["Success", "Warning", "Error", "Info"]) {
    expect(screen.getByRole("switch", { name: `Set ${tone} myself` })).not.toBeChecked();
  }
  expect(screen.getAllByText(STATUS_LOCKED_NOTE)).toHaveLength(4);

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
  // Each tone's text and mark colors are the ones the contrast check tested
  const { ink } = workedOutColors(PLACEHOLDER_PROJECT_THEME.dark, "dark");
  for (const tone of ["primary", "secondary", "info", "success", "warning", "error"] as const) {
    expect(stage.style.getPropertyValue(`--color-${tone}-ink`), tone).toBe(ink[tone]);
    expect(stage.style.getPropertyValue(`--color-${tone}-mark`), tone).toBe(ink[tone]);
  }

  expect(within(stage).getByText(PLACEHOLDER_PREVIEW_JOB.id)).toBeInTheDocument();
  expect(within(stage).getByText(PLACEHOLDER_PREVIEW_JOB.title)).toBeInTheDocument();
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

/** One failing pair on `color`, for a warning line: "Text on Panels is hard to read. Pick a darker Panels to save. (Contrast 3.9 : 1, needs 4.5 : 1.)" */
const failure = (color: ThemeProblem["color"], name: string, actual: number) => ({
  name,
  text: "#FFFFFF",
  background: "#808080",
  ratio: 4.5,
  actual,
  color,
  fix: "darker" as const,
});

const PROBLEM: ThemeProblem = {
  mode: "dark",
  color: "panels",
  failures: [failure("panels", "Text on Panels", 3.9)],
  suggestion: "#1E293B",
};
const ACCENT_PROBLEM: ThemeProblem = {
  mode: "dark",
  color: "accent",
  failures: [failure("accent", "Text on Accent", 2.1)],
};

// Behavior: with no contrast problems the pass line shows and there's no warning.
test("shows the pass line when nothing fails", () => {
  renderCard();
  expect(
    screen.getByText("Color check passed. Every color meets WCAG AA in light and dark."),
  ).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

// Behavior: with problems, a warning titled with the color check lists each
// one, and the pass line goes.
test("lists each contrast problem in an announced warning", () => {
  renderCard({ problems: [PROBLEM, ACCENT_PROBLEM] });
  const alert = screen.getByRole("alert");
  expect(within(alert).getByText(COLOR_CHECK_FAILED)).toBeInTheDocument();
  expect(within(alert).getByText(/^Text on Panels is hard to read\. .*3\.9 : 1/)).toBeInTheDocument();
  expect(within(alert).getByText(/^Text on Accent is hard to read\. .*2\.1 : 1/)).toBeInTheDocument();
  expect(screen.queryByText(/Color check passed/)).not.toBeInTheDocument();
});

// Behavior: the warning offers "Reset to preset", a way back to colors that pass.
test("the warning offers Reset to preset", async () => {
  const user = userEvent.setup();
  const props = renderCard({ problems: [PROBLEM] });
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

// Behavior: a status color's switch unlocks it. Unlocked, it's a color field
// the person sets, and turning the switch off locks it again.
test("a status color's switch unlocks it to set by hand, and locks it again", async () => {
  const user = userEvent.setup();
  const props = renderCard({ status: { warning: "#AA7700" } });

  const warning = screen.getByRole("switch", { name: "Set Warning myself" });
  expect(warning).toBeChecked();
  expect(colorButton("Warning")).toHaveTextContent("#AA7700");
  expect(screen.getAllByText(STATUS_LOCKED_NOTE)).toHaveLength(3);

  await user.click(warning);
  expect(props.onStatusLockChange).toHaveBeenCalledWith("warning", true);
  await user.click(screen.getByRole("switch", { name: "Set Success myself" }));
  expect(props.onStatusLockChange).toHaveBeenCalledWith("success", false);
});

// Behavior: each problem offers its suggested color as a button, and one
// with no color that passes says so and points to Reset to preset.
test("each problem offers its suggestion, or says there's none", async () => {
  const user = userEvent.setup();
  const props = renderCard({
    problems: [PROBLEM, ACCENT_PROBLEM],
  });
  const alert = screen.getByRole("alert");

  await user.click(within(alert).getByRole("button", { name: "Use #1E293B for Panels" }));
  expect(props.onApplySuggestion).toHaveBeenCalledWith(PROBLEM);
  expect(within(alert).getByText(NO_SUGGESTION_NOTE)).toBeInTheDocument();
  expect(within(alert).getByRole("button", { name: "Reset to preset" })).toBeInTheDocument();
});

/** A status color's row in the Status colors list, found by its name. */
function statusRow(name: string): HTMLElement {
  const rows = within(screen.getByRole("list", { name: "Status colors" })).getAllByRole("listitem");
  const row = rows.find((item) => within(item).queryByText(name, { exact: true }));
  if (!row) throw new Error(`No status row named ${name}`);
  return row;
}

// Behavior (PPLT-678): on a mid-gray Panels no color of a status hue reads on
// every surface, so each locked status shows a color of its hue (not black)
// and says which surface to change.
test("a locked status no color of its hue can make read names the surface to change", () => {
  renderCard({
    mode: "light",
    colors: { ...PLACEHOLDER_PROJECT_THEME.light, panels: "#5A5A5A" },
    linked: false,
  });
  expect(screen.getAllByText(STATUS_BLOCKED_NOTE.replaceAll("{surface}", "Panels"))).toHaveLength(4);
  expect(screen.queryByText(STATUS_LOCKED_NOTE)).not.toBeInTheDocument();
  expect(statusRow("Success")).not.toHaveTextContent("#000100");
  expect(statusRow("Error")).not.toHaveTextContent("#080000");
});
