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

/* Button's states: every color in solid, outline and soft, each size,
 * icon-only and icon with text, loading, disabled, active, wide and subtle,
 * plus a link, a download and screen-reader-only context. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bell, Copy, Download as DownloadIcon, LayoutGrid, Play, Settings } from "lucide-react";
import { expect, within } from "storybook/test";
import { Button } from "./Button";
import type { ButtonSize, ButtonStyle, ButtonVariant } from "./buttonStyle";

const meta = {
  title: "UI/Button",
  component: Button,
  args: { label: "Run workflow", variant: "primary" },
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = {};

/** navTo needs the router; the preview wraps every story in one. */
export const Link: Story = {
  args: { label: "Open Jobs Console", variant: "neutral", navTo: "/jobs-console" },
};

/** A row's button: screen readers hear "Edit a.vance", sighted users see Edit. */
export const WithSrLabel: Story = {
  render: () => <Button size="xs" outline label="Edit" srLabel="a.vance" />,
};

/** A row's icon button: the tooltip says "Copy key", screen readers hear "Copy key k-2026-01". */
export const IconWithSrLabel: Story = {
  render: () => <Button variant="ghost" size="xs" ariaLabel="Copy key" srLabel="k-2026-01" icon={<Copy />} />,
};

/** A download: a real link with the download attribute, styled as the button. */
export const Download: Story = {
  args: {
    label: "Download",
    outline: true,
    size: "sm",
    download: { href: "data:text/plain,Sample", filename: "sample.txt" },
  },
};

const VARIANTS: ButtonVariant[] = [
  "neutral",
  "primary",
  "secondary",
  "accent",
  "info",
  "success",
  "warning",
  "error",
  "ghost",
];

/** Every color in one style, so the accessibility check covers each one's text
 * in both themes. Outline and soft show the color as text on the page, where
 * contrast is hardest. */
function AllVariants(style: Pick<ButtonStyle, "outline" | "soft">) {
  return (
    <div className="flex flex-wrap gap-2">
      {VARIANTS.map((variant) => (
        <Button key={variant} label={variant} variant={variant} {...style} />
      ))}
    </div>
  );
}

export const EveryColor: Story = { render: () => <AllVariants /> };
export const EveryColorOutline: Story = { render: () => <AllVariants outline /> };
export const EveryColorSoft: Story = { render: () => <AllVariants soft /> };

const SIZES: ButtonSize[] = ["xs", "sm", "md", "lg"];

/** Each size sets the height, and an icon scales with it. `md` is the default; rows and toolbars use `xs` or `sm`. */
export const Sizes: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      {SIZES.map((size) => (
        <Button key={size} variant="primary" size={size} label={`Run workflow (${size})`} icon={<Play />} />
      ))}
    </div>
  ),
};

/** An icon beside the label, on either side. The icon side has less padding, so it doesn't look wider. */
export const IconAndText: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      <Button label="Run workflow" variant="primary" icon={<Play />} />
      <Button label="Download" outline icon={<DownloadIcon />} iconPosition="right" />
    </div>
  ),
};

/** Icon-only: a square named by `ariaLabel`, which also shows as a tooltip on hover and keyboard focus. */
export const IconOnly: Story = {
  args: { label: undefined, icon: <Settings />, ariaLabel: "Project settings", variant: "neutral" },
};

/** `shape="circle"` for a round icon button. */
export const IconOnlyCircle: Story = {
  args: { label: undefined, icon: <Bell />, ariaLabel: "Notifications", shape: "circle", variant: "neutral" },
};

/** A ghost icon toolbar, in the rail style: muted until hovered, primary when `active`, and full with `muted={false}`. */
export const GhostIconToolbar: Story = {
  render: () => (
    <div className="flex items-center gap-1">
      <Button variant="ghost" icon={<LayoutGrid />} ariaLabel="Workflows" active />
      <Button variant="ghost" icon={<Settings />} ariaLabel="Project settings" />
      <Button variant="ghost" icon={<Bell />} ariaLabel="Notifications" muted={false} />
    </div>
  ),
};

/** Loading: a spinner leads the label (or replaces the icon), and the button is busy and ignores clicks. */
export const Loading: Story = { args: { loading: true } };

/** Loading with an icon: the spinner takes the icon's place, so the button keeps its width. */
export const LoadingWithIcon: Story = { args: { loading: true, icon: <Play /> } };

/** Disabled: dimmed, out of the Tab order and ignores clicks. */
export const Disabled: Story = { args: { disabled: true } };

/** Active: pressed, such as the current choice in a row of buttons. */
export const Active: Story = {
  render: () => (
    <div className="join">
      <Button label="Day" outline size="sm" className="join-item" />
      <Button label="Week" outline size="sm" className="join-item" active />
      <Button label="Month" outline size="sm" className="join-item" />
    </div>
  ),
};

/** Wide: fills its container, as the Workflow Console's Approve & Execute Pipeline does. */
export const Wide: Story = {
  args: { label: "Approve & Execute Pipeline", wide: true },
  decorators: [
    (Story) => (
      <div className="w-80">
        <Story />
      </div>
    ),
  ],
};

/** Subtle: an outline with no variant that stays faint until hovered, for secondary actions such as Request Revision (E.1). */
export const Subtle: Story = {
  args: { label: "Request Revision", variant: undefined, outline: true, subtle: true },
};

/** An icon-only button beside the value it acts on, where a tooltip would only
 * repeat what is in view: `tooltip={false}`. The name is still `ariaLabel`. */
export const IconOnlyNoTooltip: Story = {
  render: () => (
    <div className="flex items-center gap-1 text-sm text-base-content">
      <code>9f3c1a</code>
      <Button variant="ghost" icon={<Copy />} ariaLabel="Copy key ID" srLabel="9f3c1a" tooltip={false} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole("button", { name: "Copy key ID 9f3c1a" });
    await expect(button.closest("[data-tip]")).toBeNull();
  },
};
