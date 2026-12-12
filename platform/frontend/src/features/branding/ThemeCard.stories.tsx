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

/* Project settings' Theme card (Figma G′.6) working on placeholder content,
 * on its own so its states can be reviewed in both themes. On the app's
 * Branding tab it shares the tab's save bar. A feature component, so it
 * isn't listed under UI. The card opens on the set the toolbar's theme
 * shows. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { resetSavedProjectTheme } from "./projectThemeSession";
import { ThemeCard } from "./ThemeCard";
import { PLACEHOLDER_PREVIEW_JOB, PLACEHOLDER_THEME_PRESETS } from "./themePlaceholders";
import { useProjectThemeDraft } from "./useProjectThemeDraft";

/** The card with its draft hook, as the Branding tab wires it, minus the tab's save bar. */
function ThemeCardWithDraft() {
  return (
    <ThemeCard
      presets={PLACEHOLDER_THEME_PRESETS}
      previewJob={PLACEHOLDER_PREVIEW_JOB}
      {...useProjectThemeDraft()}
    />
  );
}

const meta = {
  title: "Features/Branding/Theme card",
  component: ThemeCardWithDraft,
  parameters: { a11y: { test: "error" } },
  decorators: [
    (Story, { globals }) => {
      // Each story starts from the placeholder project, not an earlier story's Save
      resetSavedProjectTheme();
      // The card opens on the person's theme, read on its first render. The
      // app sets it before loading (index.html), but the toolbar's theme
      // addon sets it only after the story renders, so set it first here.
      document.documentElement.setAttribute("data-theme", globals.theme === "light" ? "light" : "dark");
      return (
        <div className="w-[720px] max-w-full">
          <Story />
        </div>
      );
    },
  ],
} satisfies Meta<typeof ThemeCardWithDraft>;

export default meta;
type Story = StoryObj<typeof meta>;

type Canvas = ReturnType<typeof within>;

const colorButton = (canvas: Canvas, label: string) =>
  canvas.getAllByRole("button").find((button: HTMLElement) => button.textContent?.startsWith(label))!;

async function setColor(canvas: Canvas, label: string, hex: string) {
  await userEvent.click(colorButton(canvas, label));
  const field = canvas.getByRole("textbox", { name: "Hex value" });
  await userEvent.clear(field);
  await userEvent.type(field, hex);
  await userEvent.keyboard("{Escape}");
}

/** As G′.6 draws it: the Custom preset, Linked on, and every text passing. */
export const Default: Story = {};

/** Linked off with its own Panels, so all three tiles can be set. */
export const LinkedOff: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("switch", { name: "Linked" }));
    const panels = document.documentElement.dataset.theme === "light" ? "#E2ECEF" : "#16262A";
    await setColor(canvas, "Panels", panels);
  },
};

/** A Panels too far from Page: the warning names it and its ratio, and Save does nothing. */
export const ContrastFails: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("switch", { name: "Linked" }));
    // Gray enough that the text Page, Panels and Lines share can't reach 4.5 : 1
    const panels = document.documentElement.dataset.theme === "light" ? "#5A5A5A" : "#808080";
    await setColor(canvas, "Panels", panels);
  },
};

/** Warning unlocked: its field replaces the worked-out swatch, starting at the app's own Warning. */
export const StatusUnlocked: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("switch", { name: "Set Warning myself" }));
  },
};

/** An unlocked Warning that can't read on the page: the warning suggests a passing color of its hue. */
export const StatusFails: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("switch", { name: "Set Warning myself" }));
    const warning = document.documentElement.dataset.theme === "light" ? "#FFD966" : "#5A4300";
    await setColor(canvas, "Warning", warning);
  },
};

/** StatusFails after its suggestion is applied: every color passes again. */
export const SuggestionApplied: Story = {
  play: async (context) => {
    await StatusFails.play!(context);
    const canvas = within(context.canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: /^Use #[0-9A-F]{6} for Warning$/ }));
  },
};
