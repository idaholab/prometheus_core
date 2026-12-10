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

/* The drawer the app shell uses below lg (Figma Small screens, PPLT-299): a
 * full-screen sheet on a phone, and from md a fixed-width panel over a
 * backdrop. Each story opens with the drawer showing; its toggle and X close
 * and reopen it. Resize the canvas below 768px to see the phone sheet. */
import { useState, type ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Drawer } from "./Drawer";

type DrawerProps = ComponentProps<typeof Drawer>;

/** The drawer with the toggle that opens it, as the header's menu button does. */
function WithToggle(props: DrawerProps) {
  const [open, setOpen] = useState(props.open);
  return (
    <div className="min-h-96 p-4">
      <Button
        variant="neutral"
        label={`Open ${props.label.toLowerCase()}`}
        ariaExpanded={open}
        ariaControls={props.id}
        onClick={() => setOpen((v) => !v)}
      />
      <Drawer {...props} open={open} onClose={() => setOpen(false)}>
        <div className="flex items-center justify-between gap-2 p-3">
          <h2 className="m-0 text-base font-bold">{props.label}</h2>
          <Button
            variant="ghost"
            icon={<X />}
            muted={false}
            ariaLabel={`Close ${props.label.toLowerCase()}`}
            onClick={() => setOpen(false)}
          />
        </div>
        {props.children}
      </Drawer>
    </div>
  );
}

const meta = {
  title: "UI/Drawer",
  component: Drawer,
  render: (args) => <WithToggle {...args} />,
  // A shared component's stories fail the build on an accessibility problem
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
  args: {
    id: "story-nav",
    label: "Navigation",
    side: "left",
    open: true,
    onClose: () => {},
    widthClass: "md:w-64",
    children: (
      <nav aria-label="Primary" data-drawer-focus className="flex flex-col gap-1 px-2">
        {["Home", "Agent Registry", "Workflows", "Approval Queue"].map((item) => (
          <a key={item} href="#" className="rounded-lg px-2.5 py-2 text-sm hover:bg-base-300">
            {item}
          </a>
        ))}
      </nav>
    ),
  },
} satisfies Meta<typeof Drawer>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The nav drawer: 256px from the left over a backdrop, a full-screen sheet on a phone. */
export const Left: Story = {};

/** The status panel: 360px from the right, for a panel that docks on the right from lg. */
export const Right: Story = {
  args: {
    id: "story-status",
    label: "Status panel",
    side: "right",
    widthClass: "md:w-[360px]",
    children: <p className="m-0 px-3 text-sm text-base-content/60">No Active Jobs</p>,
  },
};

/** From lg the same panel docks in the page as a landmark: no dialog, backdrop or focus trap. */
export const Docked: Story = {
  args: {
    docked: true,
    dockedClassName: "flex w-64 flex-col border border-base-300 bg-base-200 mt-4",
  },
};
