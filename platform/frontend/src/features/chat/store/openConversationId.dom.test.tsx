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
import { afterEach, expect, test, vi } from "vitest";
import { chatStore, useOpenConversationId } from "./chat.ts";

const api = vi.hoisted(() => ({ resumeConversation: vi.fn() }));
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  api,
}));
vi.mock("@/lib/api/events", () => ({ openEventStream: () => () => {} }));

afterEach(() => chatStore.clear());

test("useOpenConversationId follows the conversation the chat opens", async () => {
  const detail = { conversation_id: "conv-A", auto_approve_steps: false, messages: [], artifacts: [] };
  api.resumeConversation.mockResolvedValue(detail);
  const { result } = renderHook(() => useOpenConversationId());
  expect(result.current).toBeNull();

  await act(() => chatStore.loadConversation("conv-A"));
  expect(result.current).toBe("conv-A");
});
