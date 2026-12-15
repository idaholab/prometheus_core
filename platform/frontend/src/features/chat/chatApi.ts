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
 * Chat's server data through RTK Query: the config, the slash commands, session
 * setup, the recent-conversations list and its rename and delete, and uploads.
 * The list is cached under `{ type: "Conversation", id: "LIST" }`; every change
 * to a conversation invalidates it, and so does the end of a turn or a task on
 * the event stream. Rename and delete change the cached list at once and put it
 * back if the request fails. Sending a message and the running turn stay in the
 * chat store. Mirrors `backend/app/routers/` (see `backend/CONTRACT.md`).
 */
import { baseApi } from "@/lib/api/baseApi";
import { registerStreamRules } from "@/lib/api/streamCache";
import type {
  CommandListResponse,
  ConfigResponse,
  ConversationDetailResponse,
  ConversationHistoryResponse,
  ConversationResumeRequest,
  ConversationSummary,
  CreateSessionRequest,
  SessionResponse,
  UploadDescriptor,
} from "@/lib/api/types";

const CONVERSATION_LIST = { type: "Conversation", id: "LIST" } as const;

/** How many conversations the sidebar lists. */
const RECENT_LIMIT = 20;

/**
 * Undo an optimistic list patch when its request fails, then refetch the list. The undo
 * puts back the whole list as it was before the edit, so a list that arrived while the
 * request ran (a turn ending, the pending poll) is lost until the refetch answers.
 */
function undoOnFailure(
  queryFulfilled: Promise<unknown>,
  patch: { undo: () => void },
  dispatch: (action: ReturnType<typeof chatApi.util.invalidateTags>) => unknown,
): void {
  queryFulfilled.catch(() => {
    patch.undo();
    dispatch(chatApi.util.invalidateTags([CONVERSATION_LIST]));
  });
}

export const chatApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getConfig: build.query<ConfigResponse, void>({
      query: () => "/config",
    }),
    listCommands: build.query<CommandListResponse, void>({
      query: () => "/commands",
    }),

    getRecentConversations: build.query<ConversationHistoryResponse, void>({
      query: () => `/conversations/recent?limit=${RECENT_LIMIT}`,
      providesTags: [CONVERSATION_LIST],
    }),
    /** `bindSeq` orders rebinds: the server ignores one older than the last it applied. */
    createSession: build.mutation<SessionResponse, { profile?: string; bindSeq: number }>({
      query: ({ profile, bindSeq }) => {
        const body: CreateSessionRequest = { bind_seq: bindSeq };
        if (profile) body.profile = profile;
        return { url: "/sessions", method: "POST", body };
      },
      invalidatesTags: [CONVERSATION_LIST],
    }),
    /** Rebind the session to a past conversation; the next chat turn continues it. */
    resumeConversation: build.mutation<ConversationDetailResponse, { id: string; bindSeq: number }>({
      query: ({ id, bindSeq }) => {
        const body: ConversationResumeRequest = { bind_seq: bindSeq };
        return { url: `/conversations/${encodeURIComponent(id)}/resume`, method: "POST", body };
      },
      invalidatesTags: [CONVERSATION_LIST],
    }),
    // Rename and delete patch the cached list at once. A list request already in flight
    // when the edit starts was read before it, so its answer can briefly show the old row
    // again; the refetch the edit's invalidation starts replaces it. We accept that
    // flicker rather than track pending edits.
    renameConversation: build.mutation<ConversationSummary, { id: string; title: string }>({
      query: ({ id, title }) => ({
        url: `/conversations/${encodeURIComponent(id)}`,
        method: "PATCH",
        body: { title },
      }),
      onQueryStarted({ id, title }, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          chatApi.util.updateQueryData("getRecentConversations", undefined, (draft) => {
            const row = draft.conversations.find((c) => c.conversation_id === id);
            if (row) row.title = title;
          }),
        );
        undoOnFailure(queryFulfilled, patch, dispatch);
      },
      // A failure refetches in `undoOnFailure`, after the undo.
      invalidatesTags: (_result, error) => (error ? [] : [CONVERSATION_LIST]),
    }),
    /** Soft delete: the conversation drops out of `getRecentConversations`. */
    deleteConversation: build.mutation<void, string>({
      query: (id) => ({ url: `/conversations/${encodeURIComponent(id)}`, method: "DELETE" }),
      onQueryStarted(id, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          chatApi.util.updateQueryData("getRecentConversations", undefined, (draft) => {
            draft.conversations = draft.conversations.filter((c) => c.conversation_id !== id);
          }),
        );
        undoOnFailure(queryFulfilled, patch, dispatch);
      },
      // A failure refetches in `undoOnFailure`, after the undo.
      invalidatesTags: (_result, error) => (error ? [] : [CONVERSATION_LIST]),
    }),

    uploadFile: build.mutation<UploadDescriptor, File>({
      query: (file) => {
        const form = new FormData();
        form.append("file", file, file.name);
        return { url: "/uploads", method: "POST", body: form };
      },
    }),
  }),
});

export const {
  useGetConfigQuery,
  useLazyListCommandsQuery,
  useGetRecentConversationsQuery,
  useCreateSessionMutation,
  useResumeConversationMutation,
  useRenameConversationMutation,
  useDeleteConversationMutation,
  useUploadFileMutation,
} = chatApi;

// A turn or a task that ends changes its conversation's row, whichever tab or
// conversation it ran in; the stream does not replay, so a reconnect after a drop refetches the list.
registerStreamRules(
  "chat",
  [
    { on: "turn_done", invalidate: [CONVERSATION_LIST] },
    { on: "task_done", invalidate: [CONVERSATION_LIST] },
  ],
  { staleOnReconnect: [CONVERSATION_LIST] },
);
