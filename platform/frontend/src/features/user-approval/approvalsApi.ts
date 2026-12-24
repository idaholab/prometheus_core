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
 * Mid-execution approval requests (docs/design/user-approval.md) through RTK Query:
 * the pending list and the answer. The list is cached under
 * `{ type: "Interaction", id: "PENDING" }` and holds the pending requests plus the
 * ones resolved this session. The `approval_requested` and `approval_resolved` events
 * patch it, and a reconnect after a drop or a reopen after a rebind (which holds the
 * stream closed, so an event sent meanwhile is lost) refetches it; a refetch keeps the
 * resolved rows and drops the pending ones it no longer lists (`mergePending`). An
 * `approval_requested` that arrives while the list has no data (its first GET still
 * out, or failed) writes the list itself, so the request is not lost. An answer's
 * record, the resolved one or (409) the one already resolved elsewhere, replaces its
 * row. Mirrors `backend/app/routers/interactions.py` (see `backend/CONTRACT.md`).
 */
import { QueryStatus } from "@reduxjs/toolkit/query/react";
import { baseApi } from "@/lib/api/baseApi";
import type { AppStore } from "@/lib/api/store";
import { registerStreamRules } from "@/lib/api/streamCache";
import type { ApprovalResolvedEvent, Interaction } from "@/lib/api/types";

export type ApprovalDecision = "accept" | "decline";

const PENDING = { type: "Interaction", id: "PENDING" } as const;

/** The `fixedCacheKey` of the answer to request `id`, so every card and toast of the
 * request reads one mutation entry. */
export const answerKey = (id: string) => `answer:${id}`;

/** `rows` with `interaction` in place of the row of its id, or added at the end. A row that
 * is no longer pending never goes back to pending (a late re-send on reconnect): `rows`
 * comes back unchanged. */
export function upsertRow(rows: Interaction[], interaction: Interaction): Interaction[] {
  const index = rows.findIndex((row) => row.id === interaction.id);
  if (index === -1) return [...rows, interaction];
  if (rows[index].state !== "pending" && interaction.state === "pending") return rows;
  return rows.map((row, i) => (i === index ? interaction : row));
}

/** `rows` with the row of `e.interaction_id` resolved as the event says; an unknown id
 * leaves `rows` unchanged. */
export function resolveRow(rows: Interaction[], e: ApprovalResolvedEvent): Interaction[] {
  if (!rows.some((row) => row.id === e.interaction_id)) return rows;
  return rows.map((row) =>
    row.id === e.interaction_id
      ? {
          ...row,
          state: e.state,
          resolved_by: e.resolved_by,
          resolved_at: row.resolved_at ?? new Date().toISOString(),
        }
      : row,
  );
}

/** What a pending-list GET carries to `merge`: the ids of the rows that were cached as
 * pending when it started. */
interface PendingListMeta {
  droppable: string[];
}

/**
 * A refetched pending list over the cached rows. The stream does not replay what it
 * missed while down, so a request answered elsewhere, expired or cancelled meanwhile is
 * only noticed by its absence: a pending row that `fresh` does not list is dropped, since
 * the list does not say how it ended. Only the ids in `droppable` may be dropped, the rows
 * that were pending when the GET started, so a request that arrived while it was out stays.
 * `droppable` is required, so a caller that forgets it cannot drop every unlisted row; a GET
 * whose meta is missing drops nothing. Rows resolved this session stay.
 * The GET leaves a row whose answer is in flight out of `droppable`, so a failed answer
 * shows its error on the card; a later refetch drops the row if it is still unlisted.
 */
export function mergePending(
  cached: Interaction[],
  fresh: Interaction[],
  droppable: readonly string[],
): Interaction[] {
  const listed = new Set(fresh.map((i) => i.id));
  const mayDrop = (id: string) => !listed.has(id) && droppable.includes(id);
  const kept = cached.filter((row) => row.state !== "pending" || !mayDrop(row.id));
  return fresh.reduce(upsertRow, kept);
}

const selectPendingList = (state: ReturnType<AppStore["getState"]>) =>
  approvalsApi.endpoints.listPendingInteractions.select()(state);

export const approvalsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    /** The user's pending requests, oldest first, plus the ones resolved this session. */
    listPendingInteractions: build.query<Interaction[], void>({
      async queryFn(_arg, api, _extraOptions, baseQuery) {
        const state = api.getState() as ReturnType<AppStore["getState"]>;
        const cached = selectPendingList(state).data ?? [];
        // A row being answered stays, so a failed answer has a card to show its error on.
        const answering = (id: string) => state.api.mutations[answerKey(id)]?.status === QueryStatus.pending;
        const meta: PendingListMeta = {
          droppable: cached
            .filter((row) => row.state === "pending" && !answering(row.id))
            .map((row) => row.id),
        };
        const result = await baseQuery("/interactions?state=pending");
        if (result.error) return { error: result.error };
        return { data: result.data as Interaction[], meta };
      },
      providesTags: [PENDING],
      merge: (cached, fresh, { baseQueryMeta }) =>
        mergePending(cached, fresh, (baseQueryMeta as Partial<PendingListMeta> | undefined)?.droppable ?? []),
    }),
    answerInteraction: build.mutation<Interaction, { id: string; decision: ApprovalDecision }>({
      query: ({ id, decision }) => ({
        url: `/interactions/${encodeURIComponent(id)}`,
        method: "POST",
        body: { decision },
        // A 409 carries the record already resolved (another tab answered, it expired,
        // or the agent stopped waiting): it is the answer, not an error.
        validateStatus: (response) => response.ok || response.status === 409,
      }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          dispatch(
            approvalsApi.util.updateQueryData("listPendingInteractions", undefined, (rows) =>
              upsertRow(rows, data),
            ),
          );
        } catch {
          // The mutation's own state carries the error.
        }
      },
    }),
  }),
});

export const { useListPendingInteractionsQuery, useAnswerInteractionMutation } = approvalsApi;

// The stream does not replay, so a reconnect after a drop refetches the list, and so does a
// reopen after a rebind: an `approval_resolved` sent while the rebind held the stream closed
// is lost, and the card would stay pending until a click got a 409.
registerStreamRules(
  "approvals",
  [
    {
      on: "approval_requested",
      // With no data yet (the first GET is out, or failed), the event writes the list. The
      // write leaves a GET in flight running, and that GET's answer then merges over it. After
      // a failed GET the write marks the list loaded with this one row, so it also refetches
      // the whole list: no remount would.
      update: (e, dispatch) =>
        dispatch((_, getState) => {
          const list = selectPendingList(getState());
          if (list.data) {
            dispatch(
              approvalsApi.util.updateQueryData("listPendingInteractions", undefined, (rows) =>
                upsertRow(rows, e.interaction),
              ),
            );
          } else {
            dispatch(
              approvalsApi.util.upsertQueryEntries([
                { endpointName: "listPendingInteractions", arg: undefined, value: [e.interaction] },
              ]),
            );
            if (list.isError) dispatch(approvalsApi.util.invalidateTags([PENDING]));
          }
        }),
    },
    {
      on: "approval_resolved",
      update: (e, dispatch) =>
        dispatch(
          approvalsApi.util.updateQueryData("listPendingInteractions", undefined, (rows) =>
            resolveRow(rows, e),
          ),
        ),
    },
  ],
  { staleOnReconnect: [PENDING], staleOnReopen: [PENDING] },
);
