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
import { expect, fn, spyOn, userEvent, waitFor, within } from "storybook/test";
import { COPY_FEEDBACK_MS, CopyButton } from "./CopyButton";

/** What the clipboard does in a story: write the text, or turn the write down. */
type Clipboard = "copies" | "refuses";

const meta = {
  title: "UI/CopyButton",
  component: CopyButton,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { text: '{\n  "status": "Running"\n}', ariaLabel: "Copy JSON" },
  beforeEach: ({ parameters }) => {
    const clipboard = parameters.clipboard as Clipboard | undefined;
    if (!clipboard) return;
    // A stand-in clipboard, so a story never writes to the real one and can
    // show a refused copy. Here, not in a decorator, so it's put back when the
    // story closes and the next story gets the browser's own clipboard
    const writeText =
      clipboard === "copies"
        ? fn().mockResolvedValue(undefined)
        : fn().mockRejectedValue(new DOMException("Write permission denied.", "NotAllowedError"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    return () => {
      Reflect.deleteProperty(navigator, "clipboard");
    };
  },
} satisfies Meta<typeof CopyButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Holds back the next COPY_FEEDBACK_MS timer, the reset the click starts, so
 * the result stays until the story closes and the play function and the
 * accessibility check both see it however slowly the browser runs. Every
 * other timer goes through, and setTimeout is put back once the reset is held.
 */
function holdNextReset() {
  const realSetTimeout = window.setTimeout;
  const spy = spyOn(window, "setTimeout").mockImplementation(((
    handler: TimerHandler,
    timeout?: number,
    ...rest: unknown[]
  ) => {
    if (timeout !== COPY_FEEDBACK_MS) return realSetTimeout(handler, timeout, ...rest);
    spy.mockRestore();
    return 0;
  }) as typeof setTimeout);
  return spy;
}

/** Clicks the button and waits for the status region to read `status`. */
const copyAndRead =
  (status: string): Story["play"] =>
  async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const held = holdNextReset();
    try {
      // The name is the label or ariaLabel, then the srLabel
      const name = [args.label ?? args.ariaLabel, args.srLabel].filter(Boolean).join(" ");
      await userEvent.click(canvas.getByRole("button", { name }));
      await expect(navigator.clipboard.writeText).toHaveBeenCalledWith(args.text);
      // The reset is scheduled with the result, so it's held once this passes
      await waitFor(() => expect(canvas.getByRole("status")).toHaveTextContent(status));
    } finally {
      // Already put back when the reset was held; this covers a failed click
      held.mockRestore();
    }
  };

/** Icon-only, the default: a ghost button whose name shows as its tooltip on hover or focus. */
export const IconOnly: Story = {};

/** After a copy: a green check for 2 seconds, and "Copied" is read out. The name stays the same. */
export const IconOnlyCopied: Story = {
  parameters: { clipboard: "copies" satisfies Clipboard },
  play: copyAndRead("Copied"),
};

/** The browser turned the copy down: a red X for 2 seconds, and "Couldn't copy" is read out with what to do instead. */
export const IconOnlyFailed: Story = {
  parameters: { clipboard: "refuses" satisfies Clipboard },
  play: copyAndRead("Couldn't copy"),
};

/** With a label: an outlined button, for a copy that stands on its own in a toolbar or a card. */
export const Labelled: Story = { args: { label: "Copy", srLabel: "JSON", ariaLabel: undefined } };

/** With a label, after a copy: the check and "Copied" for 2 seconds. */
export const LabelledCopied: Story = {
  args: { label: "Copy", srLabel: "JSON", ariaLabel: undefined },
  parameters: { clipboard: "copies" satisfies Clipboard },
  play: copyAndRead("Copied"),
};

/** With a label, after a refused copy: the X and "Couldn't copy" for 2 seconds. */
export const LabelledFailed: Story = {
  args: { label: "Copy", srLabel: "JSON", ariaLabel: undefined },
  parameters: { clipboard: "refuses" satisfies Clipboard },
  play: copyAndRead("Couldn't copy"),
};

/** In a table row: `srLabel` names the row's key for screen readers ("Copy key 9f3c1a"), while the tooltip says "Copy key". */
export const WithSrLabel: Story = {
  args: { text: "9f3c1a", ariaLabel: "Copy key", srLabel: "9f3c1a" },
  decorators: [
    (Story) => (
      <div className="flex items-center gap-1 text-sm text-base-content">
        <code>9f3c1a</code>
        <Story />
      </div>
    ),
  ],
};

/** Beside the value it copies, where a tooltip would only repeat it: `tooltip={false}`. */
export const NoTooltip: Story = {
  args: { text: "9f3c1a", ariaLabel: "Copy key", srLabel: "9f3c1a", tooltip: false },
  decorators: [
    (Story) => (
      <div className="flex items-center gap-1 text-sm text-base-content">
        <code>9f3c1a</code>
        <Story />
      </div>
    ),
  ],
};
