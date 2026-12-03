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
import type { Interaction } from "@/lib/api/types";
import { approvalStore, useAnswerApproval, useApprovals } from "./store.ts";

const api = vi.hoisted(() => ({ answerInteraction: vi.fn(), listPendingInteractions: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

afterEach(() => approvalStore.clear());

const interaction: Interaction = {
  id: "ia_1",
  kind: "approval",
  conversation_id: "c-1",
  task_id: "t-1",
  agent: "thermal-agent",
  skill: "run",
  message: "Delete?",
  state: "pending",
  created_at: "2026-11-17T12:00:00Z",
  expires_at: "2026-11-17T12:15:00Z",
};

test("useApprovals re-renders on every change until unmounted", () => {
  let renders = 0;
  const { result, unmount } = renderHook(() => {
    renders += 1;
    return useApprovals();
  });
  expect(result.current.size).toBe(0);

  act(() => approvalStore.onRequested({ type: "approval_requested", interaction }));
  expect(result.current.get("ia_1")?.interaction.state).toBe("pending");

  unmount();
  const before = renders;
  act(() => approvalStore.clear());
  expect(renders).toBe(before);
});

test("useAnswerApproval answers through the store and stays the same function across renders", async () => {
  act(() => approvalStore.onRequested({ type: "approval_requested", interaction }));
  api.answerInteraction.mockResolvedValue({ ...interaction, state: "accepted", resolved_by: "user" });
  const { result, rerender } = renderHook(() => useAnswerApproval());
  const first = result.current;
  rerender();
  expect(result.current).toBe(first);

  await act(() => result.current("ia_1", "accept"));
  expect(api.answerInteraction).toHaveBeenCalledWith("ia_1", "accept");
  expect(approvalStore.get("ia_1")?.interaction.state).toBe("accepted");
});
