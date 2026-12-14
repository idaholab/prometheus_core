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
import { expect, fn, waitFor, within } from "storybook/test";
import { FileDrop } from "./FileDrop";

/* As in the Logo section of Org and Project settings (Figma F′.4 and G′.6),
 * where it sits beside the current logo on a 618px-wide row. The padding
 * leaves room for the focus ring, which draws outside the zone. */
const meta = {
  title: "UI/FileDrop",
  component: FileDrop,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  decorators: [
    (Story) => (
      <div className="w-[39.625rem] max-w-full p-2">
        <Story />
      </div>
    ),
  ],
  args: {
    accept: [".svg", ".png", "image/svg+xml", "image/png"],
    label: "or drop an SVG or PNG",
    hint: "Square, at least 64 × 64. Shown at 32 px in the sidebar.",
    onFile: fn(),
  },
} satisfies Meta<typeof FileDrop>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Fires a real drag event on the zone carrying `files`, as dragging a file
 * from the desktop would (Storybook can't drag a real file in). */
function drag(canvasElement: HTMLElement, type: "dragenter" | "drop", ...files: File[]) {
  const zone = within(canvasElement).getByRole("button", { name: "Upload" }).closest("[data-state]")!;
  const dataTransfer = new DataTransfer();
  for (const file of files) dataTransfer.items.add(file);
  zone.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
}

/** Nothing chosen yet. Click Upload, or drop a file, to choose one. */
export const Empty: Story = {};

/** While a file is held over it: a primary border and tint show the drop will land here. */
export const DragOver: Story = {
  play: async ({ canvasElement }) => {
    drag(canvasElement, "dragenter", new File([""], "logo.svg", { type: "image/svg+xml" }));
    // So the story fails if the drag didn't reach it, rather than checking the empty state
    await waitFor(() =>
      expect(canvasElement.querySelector("[data-state]")).toHaveAttribute("data-state", "dragging"),
    );
  },
};

/** After a file of another type: the border turns to the error color and a message says what to choose. */
export const RejectedFile: Story = {
  play: async ({ canvasElement }) => {
    const photo = new File(["jpg"], "site-photo.jpg", { type: "image/jpeg" });
    drag(canvasElement, "drop", photo);
    await waitFor(() =>
      expect(within(canvasElement).getByRole("alert")).toHaveTextContent("site-photo.jpg can't be used"),
    );
  },
};

/** The hint is optional, e.g. for a data file with nothing more to say. */
export const NoHint: Story = {
  args: { accept: [".csv"], label: "or drop a CSV", hint: undefined },
};
