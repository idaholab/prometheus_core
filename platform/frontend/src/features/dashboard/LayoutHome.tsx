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

import { useRef, useState } from "react";
import { Chat } from "@/features/chat";
import { Drawer } from "@/components/ui/Drawer";
import { StatusPanel } from "./StatusPanel";

/** The status panel's id, for the header toggle's aria-controls. */
export const STATUS_PANEL_ID = "home-status-panel";

interface LayoutHomeProps {
  /** The status rail is collapsed to its icon strip (lg up). */
  statusCollapsed: boolean;
  onStatusCollapsedChange: (collapsed: boolean) => void;
  /** Below lg the panel is a drawer over the chat instead of a docked rail. */
  statusDocked?: boolean;
  /** Below lg: whether the drawer is open, and how to close it. */
  statusDrawerOpen?: boolean;
  onStatusDrawerClose?: () => void;
  /** Below lg: open the drawer, when the panel has something to show (an upload
   * line clicked in the chat, or a panel-only artifact arriving). */
  onStatusDrawerOpen?: () => void;
  /** The chat add menu's "Browse all workflows…". */
  onBrowseWorkflows?: () => void;
}

/**
 * Home layout, the merged command center (Figma dashboard-home / -chat /
 * -artifacts): the live Chat on the left, a persistent status rail on the
 * right. Chat is always mounted. It swaps its own transcript area for the
 * Figma welcome screen while idle, and keeps its composer either way.
 * PageHome supplies the rail state.
 *
 * Below lg (Figma Small screens, T.3 and P.3) the rail never stacks under the
 * chat: it is a drawer from the right, 360px on a backdrop from md and a
 * full-screen sheet on a phone, opened from the header. The chat underneath
 * never resizes.
 *
 * The scroll container ref lives here (not in Chat) so this panel and the
 * status rail scroll independently and the scrollbar sits at the panel
 * boundary rather than hugging Chat's narrower centered message column.
 */
export function LayoutHome({
  statusCollapsed,
  onStatusCollapsedChange,
  statusDocked = true,
  statusDrawerOpen = false,
  onStatusDrawerClose,
  onStatusDrawerOpen,
  onBrowseWorkflows,
}: LayoutHomeProps) {
  // Only a drawer closes, and only below lg, where LayoutApp passes this
  const closeDrawer = () => onStatusDrawerClose?.();
  const scrollRef = useRef<HTMLDivElement>(null);
  // An artifact open in the panel gets about half the width on large screens;
  // the card list keeps the narrow rail. Drag-resizing is PPLT-483.
  const [viewerOpen, setViewerOpen] = useState(false);
  const openWidth = viewerOpen ? "w-1/2 min-w-96" : "w-96 xl:w-[26rem]";
  const collapsed = statusDocked && statusCollapsed;

  return (
    <div className="flex flex-1 overflow-hidden">
      <section className="flex min-w-0 flex-1 flex-col lg:border-r lg:border-base-300">
        <Chat scrollContainerRef={scrollRef} onBrowseWorkflows={onBrowseWorkflows} />
      </section>
      <Drawer
        id={STATUS_PANEL_ID}
        label="Status panel"
        side="right"
        open={statusDrawerOpen}
        onClose={closeDrawer}
        widthClass="md:w-[360px]"
        docked={statusDocked}
        dockedClassName={`flex shrink-0 flex-col overflow-hidden transition-[width] duration-200 ${
          collapsed ? "w-16" : openWidth
        }`}
      >
        <StatusPanel
          collapsed={collapsed}
          onCollapse={() => onStatusCollapsedChange(true)}
          onExpand={() => onStatusCollapsedChange(false)}
          onClose={statusDocked ? undefined : closeDrawer}
          onReveal={statusDocked ? undefined : onStatusDrawerOpen}
          onViewerOpenChange={setViewerOpen}
        />
      </Drawer>
    </div>
  );
}
