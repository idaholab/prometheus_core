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
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { SaveBar, type SaveBarStatus } from "./SaveBar";

/* The bar sits last in a page's scrolling content area, so each story puts it
 * under a short stand-in for a settings form, in a box the width of one. */
const meta = {
  title: "UI/SaveBar",
  component: SaveBar,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  decorators: [
    (Story) => (
      <div className="flex h-64 w-[55rem] max-w-full flex-col overflow-y-auto bg-base-100">
        <div className="flex-1 p-6 text-sm text-base-content">
          Org settings › Branding &amp; customization
        </div>
        <Story />
      </div>
    ),
  ],
  args: {
    changedFields: ["Org logo"],
    onDiscard: fn(),
    onSave: fn(),
  },
} satisfies Meta<typeof SaveBar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Nothing changed since the last save: there's no bar. */
export const Hidden: Story = { args: { changedFields: [] } };

/** After a change: what changed, Discard changes and Save. */
export const Unsaved: Story = {};

/** Several changes, listed in the order the page shows them. */
export const SeveralFields: Story = { args: { changedFields: ["Org name", "Org logo", "Default theme"] } };

/** While the save is in flight: Save shows a spinner and Discard changes waits. */
export const Saving: Story = { args: { status: "saving" } };

/** The save didn't go through: the changes stay and Save becomes Try again. */
export const Failed: Story = { args: { status: "failed" } };

/** A field and the bar, with a save that goes through after a short wait. */
function SavingDemo() {
  const [name, setName] = useState("MARVEL");
  const [saved, setSaved] = useState("MARVEL");
  const [status, setStatus] = useState<SaveBarStatus>("idle");
  const save = () => {
    setStatus("saving");
    setTimeout(() => {
      setSaved(name);
      setStatus("idle");
    }, 600);
  };
  return (
    <>
      <label className="flex flex-col gap-1 px-6 pb-6 text-xs font-medium text-base-content">
        Org name
        <input
          className="input input-sm w-64"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <SaveBar
        changedFields={name === saved ? [] : ["Org name"]}
        onDiscard={() => setName(saved)}
        onSave={save}
        status={status}
      />
    </>
  );
}

/**
 * The save went through: the bar says "Changes saved", without buttons, for
 * a moment, then hides and focus goes back to the field. Change the field and
 * press Save to see it again.
 */
export const Saved: Story = {
  render: () => <SavingDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByRole("textbox", { name: "Org name" }), " Lab");
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    const bar = canvas.getByRole("region", { name: "Save changes" });
    await waitFor(() => expect(bar).toHaveTextContent("Changes saved"));
  },
};

/** Save was turned away because something on the page is wrong: the bar says what to fix. */
export const Blocked: Story = {
  args: { changedFields: ["Theme (dark colors)"], problem: "Fix the Theme colors to save." },
};
