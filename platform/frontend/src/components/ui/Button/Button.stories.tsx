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

/* A first story, to show the Storybook setup works (PPLT-507): the app's CSS,
 * the theme switch and the router. Button's full set of states comes in
 * PPLT-509. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Copy } from "lucide-react";
import { expect, within } from "storybook/test";
import { Button } from "./Button";
import type { ButtonStyle, ButtonVariant } from "./buttonStyle";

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
 * contrast is hardest. PPLT-509 adds the rest of Button's states. */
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

/** An icon-only button beside the value it acts on, where a tooltip would only
 * repeat what is in view: `tooltip={false}`. The name is still `ariaLabel`. For
 * the Key ID cell of the signing-keys table (PPLT-291). */
export const IconOnlyNoTooltip: Story = {
  render: () => (
    <div className="flex items-center gap-1 text-sm text-base-content">
      <code>9f3c1a</code>
      <Button variant="ghost" icon={<Copy />} ariaLabel="Copy key ID 9f3c1a" tooltip={false} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole("button", { name: "Copy key ID 9f3c1a" });
    await expect(button.closest("[data-tip]")).toBeNull();
  },
};

/** A text button whose label alone is ambiguous: `ariaLabel` names it "Copy
 * JSON" while it shows "Copy". The name keeps the label's words. */
export const TextWithAriaLabel: Story = {
  render: () => <Button outline label="Copy" ariaLabel="Copy JSON" />,
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole("button", { name: "Copy JSON" });
    await expect(button).toHaveTextContent(/^Copy$/);
  },
};
