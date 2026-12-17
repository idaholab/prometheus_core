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

/* The chat composer's height, in a real browser with the app's CSS, since jsdom does no
 * layout. The chat store and the API client are mocked as in Chat.dom.test.tsx, and a
 * fetch stub answers the requests the composer makes on its own. */
import { createRef } from "react";
import { Provider } from "react-redux";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import type { ConfigResponse, UploadDescriptor } from "@/lib/api/types";
import { createAppStore } from "@/lib/api/store";
import { Chat } from "./Chat";

vi.mock("./store/chat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./store/chat")>();
  return {
    ...actual,
    useChatState: () => ({ items: [], awaiting: false, resumingConversationId: null, conversationId: null }),
  };
});
vi.mock("@/lib/api/events", () => ({ openEventStream: () => () => {} }));

const CONFIG: ConfigResponse = {
  profiles: [],
  chat_intro: "",
  chat_suggestion_title: "",
  workflow_suggestions: [],
  auto_approve_steps: false,
  max_upload_bytes: 100 * 1024 * 1024,
};

const FILE = new File(["hello"], "a.txt", { type: "text/plain" });
const DESCRIPTOR: UploadDescriptor = {
  upload_id: "u-a.txt",
  name: FILE.name,
  mime_type: FILE.type,
  size_bytes: FILE.size,
};

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
}

vi.stubGlobal(
  "fetch",
  vi.fn<typeof fetch>(async (input) => {
    const request = input as Request;
    const call = `${request.method} ${new URL(request.url).pathname}`;
    if (call === "GET /api/config") return json(CONFIG);
    if (call === "GET /api/commands") return json({ commands: [] });
    if (call === "GET /api/interactions") return json([]);
    if (call === "POST /api/uploads") return json(DESCRIPTOR);
    return new Response(JSON.stringify({ detail: `No stub for ${call}` }), { status: 404 });
  }),
);

const input = () => screen.getByRole("textbox", { name: "Message" });
const height = () => input().getBoundingClientRect().height;

// Behavior: the input is one line high (52px, B′.2) with nothing attached and the shorter
// attached height (40px, B′.12) with a file attached. Removing the file without typing
// gives the full 52px back, not the attached height, which clipped the line.
test("the input is one full line high again once its attachment is removed", async () => {
  const user = userEvent.setup();
  render(
    <Provider store={createAppStore()}>
      <Chat scrollContainerRef={createRef<HTMLDivElement>()} />
    </Provider>,
  );
  expect(height()).toBe(52);

  // Pick the file in the hidden input that "Attach files" opens (it has no role to find it by)
  const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const picked = new DataTransfer();
  picked.items.add(FILE);
  picker.files = picked.files;
  fireEvent.change(picker);
  const remove = await screen.findByRole("button", { name: "Remove a.txt" });
  const chip = remove.closest("[title]") as HTMLElement;
  await waitFor(() => expect(within(chip).queryByRole("img", { name: "Uploading" })).toBeNull());
  await user.type(input(), "hi");
  expect(height()).toBe(40);

  await user.click(remove);

  expect(screen.queryByRole("button", { name: "Remove a.txt" })).not.toBeInTheDocument();
  expect(height()).toBe(52);
});

// Behavior: a composer that mounts or refits while it is not laid out (a hidden tree during
// a route change, as after Run in the Workflow Console) is one full line high once shown.
// Measured hidden, the input read 0 and kept a 0px height, which left only its padding.
test("the input is one full line high once a hidden composer is shown", async () => {
  render(
    <Provider store={createAppStore()}>
      <div data-testid="frame" style={{ display: "none" }}>
        <Chat scrollContainerRef={createRef<HTMLDivElement>()} />
      </div>
    </Provider>,
  );

  screen.getByTestId("frame").style.display = "";

  await waitFor(() => expect(height()).toBe(52));
});

// Behavior: the input refits when its width changes, so text that wraps onto more lines in
// a narrower composer gets the taller height it needs instead of being cut off.
test("the input grows when a narrower composer wraps its text onto more lines", async () => {
  const user = userEvent.setup();
  render(
    <Provider store={createAppStore()}>
      <div data-testid="frame" style={{ width: "900px" }}>
        <Chat scrollContainerRef={createRef<HTMLDivElement>()} />
      </div>
    </Provider>,
  );
  await user.type(input(), "Compare the thermal and corrosion results for SS316");
  expect(height()).toBe(52);

  screen.getByTestId("frame").style.width = "320px";

  await waitFor(() => expect(height()).toBeGreaterThan(52));
});
