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

/* The Home layout's status rail width: collapsed, the card list, and wider while
 * an artifact viewer is open. Chat and the panel are stubbed; the stub panel
 * exposes the callbacks the layout passes it. */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { LayoutHome } from "./LayoutHome.tsx";

vi.mock("@/features/chat", () => ({ Chat: () => <div>chat</div> }));
vi.mock("./StatusPanel", () => ({
  StatusPanel: (props: {
    onCollapse: () => void;
    onExpand: () => void;
    onViewerOpenChange: (open: boolean) => void;
    onClose?: () => void;
  }) => (
    <div>
      <button onClick={props.onCollapse}>collapse</button>
      <button onClick={props.onExpand}>expand</button>
      <button onClick={() => props.onViewerOpenChange(true)}>open viewer</button>
      <button onClick={() => props.onViewerOpenChange(false)}>close viewer</button>
      {props.onClose && <button onClick={props.onClose}>close panel</button>}
    </div>
  ),
}));

const rail = () => screen.getByRole("complementary", { name: "Status panel" });

test("the rail is narrow for the card list and about half the width with a viewer open", async () => {
  const user = userEvent.setup();
  render(<LayoutHome statusCollapsed={false} onStatusCollapsedChange={() => {}} />);
  expect(rail()).toHaveClass("w-96");

  await user.click(screen.getByText("open viewer"));
  expect(rail()).toHaveClass("w-1/2");
  expect(rail()).not.toHaveClass("w-96");

  await user.click(screen.getByText("close viewer"));
  expect(rail()).toHaveClass("w-96");
});

test("a collapsed rail stays the icon strip, and the panel's toggles reach the page", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<LayoutHome statusCollapsed onStatusCollapsedChange={onChange} />);
  expect(rail()).toHaveClass("w-16");

  await user.click(screen.getByText("collapse"));
  await user.click(screen.getByText("expand"));
  expect(onChange.mock.calls).toEqual([[true], [false]]);
});

// jsdom loads no CSS, so these check the classes; e2e/smallScreens.spec.ts
// checks what a real browser shows.
const drawer = () => screen.getByRole("dialog", { hidden: true, name: "Status panel" });

test("below lg the panel is a modal drawer over the chat, invisible while closed", () => {
  const props = { statusCollapsed: true, onStatusCollapsedChange: () => {}, statusDocked: false };
  const { rerender } = render(<LayoutHome {...props} statusDrawerOpen={false} />);
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  expect(drawer()).toHaveClass("invisible");

  rerender(<LayoutHome {...props} statusDrawerOpen />);
  expect(drawer()).toHaveAttribute("aria-modal", "true");
  // Fixed over the page, so the chat never resizes; the docked rail's collapse doesn't apply
  expect(drawer()).toHaveClass("visible", "fixed", "w-full", "md:w-[360px]");
  expect(drawer()).not.toHaveClass("w-16");
});

test("below lg a backdrop tap closes the panel, and the backdrop is there from md only", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(
    <LayoutHome
      statusCollapsed={false}
      onStatusCollapsedChange={() => {}}
      statusDocked={false}
      statusDrawerOpen
      onStatusDrawerClose={onClose}
    />,
  );
  const backdrop = screen.getByTestId("home-status-panel-backdrop");
  expect(backdrop).toHaveClass("hidden", "md:block");

  await user.click(backdrop);
  expect(onClose).toHaveBeenCalledOnce();
});

test("below lg the panel's X closes the drawer, and the docked rail has no X", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  const props = { statusCollapsed: false, onStatusCollapsedChange: () => {} };
  const { rerender } = render(
    <LayoutHome {...props} statusDocked={false} statusDrawerOpen onStatusDrawerClose={onClose} />,
  );
  await user.click(screen.getByRole("button", { name: "close panel" }));
  expect(onClose).toHaveBeenCalledOnce();

  // Without a close handler (nothing passes one but LayoutApp) the X is harmless
  rerender(<LayoutHome {...props} statusDocked={false} statusDrawerOpen />);
  await user.click(screen.getByRole("button", { name: "close panel" }));
  expect(onClose).toHaveBeenCalledOnce();

  rerender(<LayoutHome {...props} />);
  expect(screen.queryByRole("button", { name: "close panel" })).not.toBeInTheDocument();
});
