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
import { Avatar, type AvatarShape, type AvatarSize } from "./Avatar";

/** A stand-in for an uploaded logo, like the placeholder image in Figma's logo variants. */
const PLACEHOLDER_LOGO =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">' +
      '<defs><linearGradient id="g"><stop offset="0" stop-color="#1f3b8a"/><stop offset="1" stop-color="#055e45"/></linearGradient></defs>' +
      '<rect width="48" height="48" fill="url(#g)"/>' +
      '<path d="M24 16 32 30H16Z" fill="none" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>' +
      "</svg>",
  );

const SIZES: AvatarSize[] = [28, 32, 36, 48];

const meta = {
  title: "UI/Avatar",
  component: Avatar,
  args: { name: "Idaho National Laboratory", shape: "square", size: 32 },
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
} satisfies Meta<typeof Avatar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** An org or project with no logo: its initials. */
export const Initials: Story = { args: { name: "INL" } };

/** An org or project with an uploaded logo. */
export const Logo: Story = { args: { src: PLACEHOLDER_LOGO } };

/** A logo that fails to load falls back to the initials. */
export const BrokenImage: Story = { args: { name: "Research & Development", src: "/no-such-logo.png" } };

/** An org or project with no logo, using the default atom mark instead of initials. */
export const Mark: Story = { args: { name: "Research & Development", fallback: "mark" } };

/** The atom mark in both themes side by side, on each theme's sidebar surface, at every size. */
export const MarkBothThemes: Story = {
  args: { name: "Research & Development", fallback: "mark" },
  render: (args) => (
    <div className="flex gap-4">
      {(["light", "dark"] as const).map((theme) => (
        <div
          key={theme}
          data-theme={theme}
          className="flex items-center gap-3 rounded-lg bg-base-200 p-4 text-xs text-base-content"
        >
          <span className="capitalize">{theme}</span>
          {SIZES.map((size) => (
            <Avatar key={size} {...args} size={size} />
          ))}
        </div>
      ))}
    </div>
  ),
};

/** A logo that fails to load, with the mark fallback: the atom mark shows. */
export const BrokenImageMark: Story = {
  args: { name: "Research & Development", src: "/no-such-logo.png", fallback: "mark" },
};

/** A person, in the user menu: round, with their initials. */
export const Person: Story = { args: { name: "Elena Voss", shape: "round" } };

/** A person with a photo. */
export const PersonWithPhoto: Story = { args: { name: "Elena Voss", shape: "round", src: PLACEHOLDER_LOGO } };

/** Beside its name, as in a picker row: the mark is hidden from screen readers so the name is read once. */
export const BesideItsName: Story = {
  args: { name: "Thermal Lab", decorative: true },
  render: (args) => (
    <div className="flex items-center gap-2">
      <Avatar {...args} />
      <span className="text-[13px] font-medium">{args.name}</span>
    </div>
  ),
};

function Grid({ shape }: { shape: AvatarShape }) {
  const name = shape === "square" ? "INL" : "Elena Voss";
  return (
    <div className="grid grid-cols-[auto_repeat(4,auto)] items-center justify-start gap-x-4 gap-y-3 text-xs">
      <span />
      {SIZES.map((size) => (
        <span key={size} className="text-content-muted">
          {size}
        </span>
      ))}
      <span className="text-content-muted">Initials</span>
      {SIZES.map((size) => (
        <Avatar key={size} name={name} shape={shape} size={size} />
      ))}
      <span className="text-content-muted">Logo</span>
      {SIZES.map((size) => (
        <Avatar key={size} name={name} shape={shape} size={size} src={PLACEHOLDER_LOGO} />
      ))}
      <span className="text-content-muted">Mark</span>
      {SIZES.map((size) => (
        <Avatar key={size} name={name} shape={shape} size={size} fallback="mark" />
      ))}
    </div>
  );
}

/** Every size, square, for orgs and projects: 28 and 32 in rows and menus, 36 in the switcher, 48 in settings. */
export const SquareSizes: Story = { render: () => <Grid shape="square" /> };

/** Every size, round, for people. */
export const RoundSizes: Story = { render: () => <Grid shape="round" /> };
