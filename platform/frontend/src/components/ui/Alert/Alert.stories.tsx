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

/* Alert in each tone, with and without an action, as on the Figma Components
 * page. Every story has a Dismiss button, as Figma does, except Plain. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { Alert, type AlertTone } from "./Alert";

const meta = {
  title: "UI/Alert",
  component: Alert,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  decorators: [
    (Story) => (
      <div className="w-[32.5rem] max-w-full">
        <Story />
      </div>
    ),
  ],
  args: { onDismiss: fn() },
} satisfies Meta<typeof Alert>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Figma's example text for each tone, and the action that goes with it. */
const EXAMPLES: Record<AlertTone, { title: string; message: string; action: string }> = {
  info: {
    title: "Sign-in providers changed",
    message: "New sign-ins use the updated settings. People already signed in stay signed in.",
    action: "View",
  },
  success: {
    title: "Source connected",
    message: "Files from this source show up in Artifacts within a few minutes.",
    action: "View",
  },
  warning: {
    title: "Storage is almost full",
    message: "92% of the project quota is used. Older artifacts may need cleaning up.",
    action: "View",
  },
  error: {
    title: "Couldn't load users",
    message: "The server didn't respond. Check your connection and try again.",
    action: "Try again",
  },
};

const story = (tone: AlertTone, withAction: boolean): Story => ({
  args: {
    tone,
    title: EXAMPLES[tone].title,
    children: EXAMPLES[tone].message,
    action: withAction ? { label: EXAMPLES[tone].action, onClick: fn() } : undefined,
  },
});

/** Something changed or is worth knowing. Not announced. */
export const Info = story("info", false);
export const InfoWithAction = story("info", true);
/** Something finished as asked. Not announced. */
export const Success = story("success", false);
export const SuccessWithAction = story("success", true);
/** Needs attention soon. Announced when it appears. */
export const Warning = story("warning", false);
export const WarningWithAction = story("warning", true);
/** Something failed. Announced when it appears. */
export const Error = story("error", false);
export const ErrorWithAction = story("error", true);

/** A message with no title, action or dismiss, as most screens use it today. */
export const Plain: Story = {
  args: { tone: "error", children: "The agent registry is unavailable.", onDismiss: undefined },
};
