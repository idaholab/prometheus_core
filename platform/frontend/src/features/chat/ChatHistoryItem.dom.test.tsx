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

/* A chat-history row's keyboard handling inside the nav drawer, which closes
 * on any Escape that nothing inside it has handled. The row is the real one,
 * in a real Drawer, so a handler that forgets to claim its Escape shows up
 * as the drawer closing (review-panel FE-1). The row reads its rename and delete
 * state from the RTK Query cache, so it renders under a store; `fetch` records
 * what it sends. */
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { beforeEach, expect, test, vi } from "vitest";
import { Drawer } from "@/components/ui/Drawer";
import { createAppStore } from "@/lib/api/store";
import type { ConversationSummary } from "@/lib/api/types";
import { ChatHistoryItem } from "./ChatHistoryItem";

const fetchMock = vi.fn<typeof fetch>(async () => new Response("{}", { status: 200 }));

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

const CHAT: ConversationSummary = {
  conversation_id: "c-1",
  title: "Thermal Analysis RC-7",
  query: "",
  status: "done",
  timestamp: "",
  pending: false,
};

/** The row in an open nav drawer; closing the drawer is visible as its class. */
function RowInDrawer() {
  const [open, setOpen] = useState(true);
  const [store] = useState(createAppStore);
  return (
    <Provider store={store}>
      <Drawer
        id="app-nav"
        label="Navigation"
        side="left"
        open={open}
        onClose={() => setOpen(false)}
        widthClass="md:w-64"
      >
        <ChatHistoryItem
          conversation={CHAT}
          active={false}
          onSelect={() => {}}
          onDeleted={() => {}}
          onDeleteFailed={() => {}}
        />
      </Drawer>
    </Provider>
  );
}

const drawer = () => screen.getByRole("dialog", { hidden: true, name: "Navigation" });

test("Escape while renaming cancels the rename and leaves the drawer open", async () => {
  const user = userEvent.setup();
  render(<RowInDrawer />);
  // jsdom gives <summary> no button role, as a browser does; find it by its label
  await user.click(screen.getByLabelText("Chat options"));
  await user.click(screen.getByRole("button", { name: "Rename" }));
  const field = screen.getByRole("textbox");
  await user.clear(field);
  await user.type(field, "Coolant loop");

  await user.keyboard("{Escape}");
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Thermal Analysis RC-7" })).toBeInTheDocument();
  // Cancelled, so no PATCH went out
  expect(fetchMock).not.toHaveBeenCalled();
  expect(drawer()).toHaveClass("visible");

  // With nothing left to cancel, the next Escape closes the drawer as usual
  await user.keyboard("{Escape}");
  expect(drawer()).toHaveClass("invisible");
});

// review-panel FE-2
test("Escape on an open Chat options menu closes the menu, back to its button, and leaves the drawer open", async () => {
  const user = userEvent.setup();
  render(<RowInDrawer />);
  const options = screen.getByLabelText("Chat options");
  const menu = options.closest("details")!;
  await user.click(options);
  expect(menu).toHaveAttribute("open");
  screen.getByRole("button", { name: "Rename" }).focus();

  await user.keyboard("{Escape}");
  expect(menu).not.toHaveAttribute("open");
  expect(options).toHaveFocus();
  expect(drawer()).toHaveClass("visible");

  // With the menu shut, Escape is the drawer's again
  await user.keyboard("{Escape}");
  expect(drawer()).toHaveClass("invisible");
});
