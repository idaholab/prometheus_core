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

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { baseApi } from "@/lib/api/baseApi";
import { appStore } from "@/lib/api/store";
import { eventStream } from "@/lib/api/stream";
import { chatStore, useOpenConversationId } from "./chat.ts";

vi.mock("@/lib/api/events", () => ({ openEventStream: () => () => {} }));

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  chatStore.clear();
  eventStream.stop();
  appStore.dispatch(baseApi.util.resetApiState());
  vi.unstubAllGlobals();
});

test("useOpenConversationId follows the conversation the chat opens", async () => {
  const detail = { conversation_id: "conv-A", auto_approve_steps: false, messages: [], artifacts: [] };
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(detail), { status: 200, headers: { "content-type": "application/json" } }),
  );
  const { result } = renderHook(() => useOpenConversationId());
  expect(result.current).toBeNull();

  await act(() => chatStore.loadConversation("conv-A"));
  expect(result.current).toBe("conv-A");
  const request = fetchMock.mock.calls[0][0] as Request;
  expect(`${request.method} ${new URL(request.url).pathname}`).toBe("POST /api/conversations/conv-A/resume");
});
