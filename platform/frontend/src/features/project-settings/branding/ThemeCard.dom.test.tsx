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

/* The project Theme card (Figma G′.6) as someone meets it on placeholder
 * content: what it shows, that each control responds, and that the preview
 * is painted in the project's own colors. */
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { ProjectThemeSection } from "./ProjectThemeSection.tsx";
import { ThemeCard } from "./ThemeCard.tsx";
import {
  PLACEHOLDER_PREVIEW_JOB,
  PLACEHOLDER_PROJECT_THEME,
  PLACEHOLDER_THEME_PRESETS,
} from "./themePlaceholders.ts";

const preview = () => screen.getByTestId("theme-preview");
const colorButton = (label: string) =>
  screen.getAllByRole("button").find((button) => button.textContent?.startsWith(label))!;

// Behavior: the card shows every part of G′.6's Theme card, with the
// placeholder project's Custom colors and the dark set picked.
test("shows the Theme card's parts with the placeholder project's colors", () => {
  render(<ProjectThemeSection />);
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
  expect(card).toHaveTextContent("Text passes WCAG AA on every surface and button");
  expect(screen.getByText(/Example when it fails: text on Secondary is 2.9 : 1/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Use the org theme" })).toBeInTheDocument();
});

// Behavior: the preview is one image to assistive tech, its sample card and
// buttons are inert, and it's painted in the project's colors for the mode
// shown, with readable text worked out on each.
test("the preview is a labeled image in the project's colors", () => {
  render(<ProjectThemeSection />);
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

// Behavior: with Linked on, Panels and Lines can't be changed and Page can.
// Turning Linked off makes all three tiles editable, and back on locks them.
test("Linked locks the Panels and Lines tiles", async () => {
  const user = userEvent.setup();
  render(<ProjectThemeSection />);
  const linked = screen.getByRole("switch", { name: "Linked" });
  expect(linked).toBeChecked();
  expect(colorButton("Page")).toBeEnabled();
  expect(colorButton("Panels")).toBeDisabled();
  expect(colorButton("Lines")).toBeDisabled();

  await user.click(linked);
  expect(linked).not.toBeChecked();
  expect(colorButton("Panels")).toBeEnabled();
  expect(colorButton("Lines")).toBeEnabled();
});

// Behavior: Dark | Light switches which set of colors the rows, tiles and
// preview show, and each set keeps its own edits.
test("Colors for switches between the dark and light sets, each keeping its edits", async () => {
  const user = userEvent.setup();
  render(<ProjectThemeSection />);

  await user.click(colorButton("Page"));
  const hex = screen.getByRole("textbox", { name: "Hex value" });
  await user.clear(hex);
  await user.type(hex, "#111111");
  expect(preview().style.getPropertyValue("--color-base-100")).toBe("#111111");
  await user.keyboard("{Escape}");

  await user.click(screen.getByRole("radio", { name: "Light" }));
  expect(preview()).toHaveAttribute("data-theme", "light");
  expect(colorButton("Page")).toHaveTextContent(PLACEHOLDER_PROJECT_THEME.light.page.slice(1));
  expect(preview().style.getPropertyValue("--color-base-content")).toBe("#000000");
  expect(screen.getByRole("img", { name: /Preview of the light colors/ })).toBeInTheDocument();

  await user.click(screen.getByRole("radio", { name: "Dark" }));
  expect(colorButton("Page")).toHaveTextContent("111111");
});

// Behavior: picking a preset moves the selection to it, and "Use the org
// theme" picks Org theme and shows the org's colors.
test("picking a preset selects it, and Use the org theme goes back to the org's colors", async () => {
  const user = userEvent.setup();
  render(<ProjectThemeSection />);

  await user.click(screen.getByRole("radio", { name: "Graphite" }));
  expect(screen.getByRole("radio", { name: "Graphite" })).toBeChecked();

  await user.click(screen.getByRole("button", { name: "Use the org theme" }));
  expect(screen.getByRole("radio", { name: "Org theme" })).toBeChecked();
  expect(colorButton("Primary")).toHaveTextContent("#4F46E5");
});

// Behavior: each control reports to the page through its prop, and with no
// failing color there's no warning.
test("reports each change through its prop, and shows no warning when nothing fails", async () => {
  const user = userEvent.setup();
  const props = {
    onPresetChange: vi.fn(),
    onModeChange: vi.fn(),
    onColorChange: vi.fn(),
    onLinkedChange: vi.fn(),
    onUseOrgTheme: vi.fn(),
  };
  render(
    <ThemeCard
      presets={PLACEHOLDER_THEME_PRESETS}
      preset="custom"
      mode="dark"
      colors={PLACEHOLDER_PROJECT_THEME.dark}
      linked={false}
      previewJob={PLACEHOLDER_PREVIEW_JOB}
      {...props}
    />,
  );
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByText(/Example when it fails/)).not.toBeInTheDocument();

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
