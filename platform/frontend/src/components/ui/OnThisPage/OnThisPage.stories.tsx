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

import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { OnThisPage, type OnThisPageSection } from "./OnThisPage";

const ORG_SECTIONS: OnThisPageSection[] = [
  { id: "org-name", label: "Org name" },
  { id: "org-logo", label: "Org logo" },
  { id: "org-theme", label: "Default theme" },
];

/* The list beside a settings form that scrolls in its own panel, as the
 * content area does, so the highlight can follow it. The last section is
 * short, like Default theme on F′.4. Hidden below 1024px, so view it wide. */
const meta = {
  title: "UI/OnThisPage",
  component: OnThisPage,
  parameters: { a11y: { test: "error" } },
  args: { sections: ORG_SECTIONS },
  render: (args) => (
    <div data-testid="panel" className="h-[420px] overflow-y-auto rounded-lg bg-base-100">
      <div className="flex gap-10 p-6">
        <div className="flex w-[480px] flex-col gap-5">
          {args.sections.map((section, i) => (
            <section
              key={section.id}
              id={section.id}
              className="rounded-lg border border-base-300 bg-base-200 p-5"
              style={{ minHeight: i < args.sections.length - 1 ? 360 : 120 }}
            >
              <h2 className="m-0 text-[15px] font-semibold text-base-content">{section.label}</h2>
            </section>
          ))}
        </div>
        <OnThisPage {...args} className="sticky top-6 self-start" />
      </div>
    </div>
  ),
} satisfies Meta<typeof OnThisPage>;

export default meta;
type Story = StoryObj<typeof meta>;

/** At the top of the page: the first section is current. */
export const Default: Story = {};

/** After clicking a section: the page scrolls to it, its heading has focus (with no ring, since it isn't a control) and it's current. */
export const Jumped: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("link", { name: "Org logo" }));
    await waitFor(() => expect(canvas.getByRole("heading", { name: "Org logo" })).toHaveFocus());
  },
};

/** Scrolled to the end: the short last section is current, though its top never reaches the top. */
export const ScrolledToEnd: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const panel = canvas.getByTestId("panel");
    panel.scrollTop = panel.scrollHeight;
    await waitFor(() =>
      expect(canvas.getByRole("link", { name: "Default theme" })).toHaveAttribute("aria-current", "location"),
    );
  },
};

/** Project settings (G′.6), with shorter labels. */
export const ProjectSettings: Story = {
  args: {
    sections: [
      { id: "project-name", label: "Name" },
      { id: "project-logo", label: "Logo" },
      { id: "project-theme", label: "Theme" },
    ],
  },
};

/** A label too long for the 200px column wraps under itself. */
export const LongLabels: Story = {
  args: {
    sections: [
      { id: "smtp-server", label: "Outgoing mail server" },
      { id: "smtp-sender", label: "Sender address and the reply-to address people see" },
      { id: "smtp-test", label: "Send a test email" },
    ],
  },
};
