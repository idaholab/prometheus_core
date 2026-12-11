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
 * for review in both themes until it's placed on the Branding tab
 * (PPLT-617). A feature component, so it isn't listed under UI. The card
 * opens on the set the toolbar's theme shows. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { ProjectThemeSection } from "./ProjectThemeSection";
import { resetSavedProjectTheme } from "./projectThemeSession";

const meta = {
  title: "Features/Project settings/Theme card",
  component: ProjectThemeSection,
  parameters: { a11y: { test: "error" } },
  decorators: [
    (Story) => {
      // Each story starts from the placeholder project, not an earlier story's Save
      resetSavedProjectTheme();
      return (
        <div className="w-[720px] max-w-full">
          <Story />
        </div>
      );
    },
  ],
} satisfies Meta<typeof ProjectThemeSection>;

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

/** Linked off with its own Panels, so all three tiles can be set, and the save bar lists the set. */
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
    await setColor(canvas, "Panels", "#808080");
  },
};
