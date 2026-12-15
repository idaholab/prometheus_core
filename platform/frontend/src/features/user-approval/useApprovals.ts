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

/**
 * Mid-execution approval requests (docs/design/user-approval.md), keyed by id, read
 * from the RTK Query cache (`approvalsApi`). The cached pending list holds the records,
 * and the event stream keeps it current; each answer is a mutation under
 * `fixedCacheKey` `answer:<id>`, whose state gives the entry's `answering` and `error`.
 * Both the inline card and the background toast read from here, so an answer in one
 * place, or in another tab, updates every view. The cache is emptied when a session ends.
 */

import { useCallback, useMemo } from "react";
import { shallowEqual, useSelector, useStore } from "react-redux";
import { QueryStatus } from "@reduxjs/toolkit/query/react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import type { AppStore } from "@/lib/api/store";
import type { Interaction } from "@/lib/api/types";
import {
  answerKey,
  approvalsApi,
  useListPendingInteractionsQuery,
  type ApprovalDecision,
} from "./approvalsApi";

export type { ApprovalDecision } from "./approvalsApi";

export interface ApprovalEntry {
  interaction: Interaction;
  /** A POST for this request is in flight. */
  answering: boolean;
  /** Set when the answer POST failed for a reason other than "already resolved". */
  error: string | null;
}

export type ApprovalMap = ReadonlyMap<string, ApprovalEntry>;

type RootState = ReturnType<AppStore["getState"]>;
type Mutations = RootState["api"]["mutations"];

const useAppStore = useStore.withTypes<AppStore>();
const useAppSelector = useSelector.withTypes<RootState>();

/** A resolved record shows no progress or error, whatever its answer did. */
function entryFor(interaction: Interaction, mutation: Mutations[string]): ApprovalEntry {
  const pending = interaction.state === "pending";
  return {
    interaction,
    answering: pending && mutation?.status === QueryStatus.pending,
    error:
      pending && mutation?.status === QueryStatus.rejected
        ? apiErrorMessage(mutation.error, "Could not send your answer.")
        : null,
  };
}

/** All known requests (pending and resolved this session). */
export function useApprovals(): ApprovalMap {
  // A failed list shows nothing until a request comes: the stream re-sends pending requests on
  // every connect, and the first one after a failed GET refetches the whole list
  // (`approvalsApi.ts`), as does a reconnect after a drop.
  const { data } = useListPendingInteractionsQuery();
  // Only the answers of the listed rows, compared entry by entry, so another mutation
  // (a chat rename) keeps the same map.
  const answers = useAppSelector(
    (s) => (data ?? []).map((i) => s.api.mutations[answerKey(i.id)]),
    shallowEqual,
  );
  return useMemo(() => new Map((data ?? []).map((i, n) => [i.id, entryFor(i, answers[n])])), [data, answers]);
}

/** Accept or decline a request. Progress and errors show on its entry in
 * `useApprovals()`. An unknown, resolved or already answering request is left alone. */
export function useAnswerApproval(): (id: string, decision: ApprovalDecision) => Promise<void> {
  const store = useAppStore();
  return useCallback(
    async (id: string, decision: ApprovalDecision) => {
      const state = store.getState();
      const row = approvalsApi.endpoints.listPendingInteractions
        .select()(state)
        .data?.find((i) => i.id === id);
      const mutation = state.api.mutations[answerKey(id)];
      if (!row || row.state !== "pending" || mutation?.status === QueryStatus.pending) return;
      await store.dispatch(
        approvalsApi.endpoints.answerInteraction.initiate({ id, decision }, { fixedCacheKey: answerKey(id) }),
      );
    },
    [store],
  );
}
