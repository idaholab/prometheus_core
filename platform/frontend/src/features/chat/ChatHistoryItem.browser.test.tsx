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

/* A chat-history row, in a real browser with the app's CSS. */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { setTheme, THEMES, token, TRANSPARENT } from "@/test/browserColors";
import { ChatHistoryItem } from "./ChatHistoryItem";

const CONVERSATION = {
  conversation_id: "c1",
  title: "",
  query: "",
  status: "done",
  timestamp: new Date().toISOString(),
  pending: false,
};

const noop = () => {};

for (const theme of THEMES) {
  // Behavior: the open conversation's row is the strong primary tint with a
  // primary border; any other row has no fill until hovered.
  test(`the active row is the strong primary tint, others are clear (${theme} theme)`, () => {
    setTheme(theme);
    render(
      <>
        <ChatHistoryItem
          conversation={{ ...CONVERSATION, title: "Open chat" }}
          active
          onSelect={noop}
          onRenamed={noop}
          onDeleted={noop}
        />
        <ChatHistoryItem
          conversation={{ ...CONVERSATION, conversation_id: "c2", title: "Other chat" }}
          active={false}
          onSelect={noop}
          onRenamed={noop}
          onDeleted={noop}
        />
      </>,
    );
    const row = (title: string) => getComputedStyle(screen.getByText(title).closest(".group")!);

    expect(row("Open chat").backgroundColor).toBe(token("tint-primary-strong"));
    expect(row("Open chat").borderTopColor).toBe(token("primary-mark"));
    expect(row("Other chat").backgroundColor).toBe(TRANSPARENT);
  });
}
