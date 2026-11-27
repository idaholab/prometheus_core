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
 * Typed fetch wrappers for the backend `/api` surface.
 *
 * Every call sends the auth cookie (`credentials: "include"`). Non-2xx responses
 * throw an {@link ApiError} carrying the status so callers can distinguish 401
 * (unauthenticated) from other failures. Mirrors `backend/app/routers/*`.
 */

import type {
  ArtifactMeta,
  AuthProvider,
  ChatMessageRequest,
  ChatMessageResponse,
  CommandListResponse,
  ConfigResponse,
  ConversationDetailResponse,
  ConversationHistoryResponse,
  ConversationResumeRequest,
  ConversationSummary,
  CreateSessionRequest,
  SessionResponse,
  SetupStatus,
  Interaction,
  UploadDescriptor,
  User,
  TurnStateResponse,
} from "./types";

const API_BASE = "/api";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** The `ApiError` for a failed response: the backend's `detail`, else the status text. */
async function apiError(res: Response): Promise<ApiError> {
  let detail = res.statusText;
  try {
    const body = await res.json();
    if (body && typeof body.detail === "string") detail = body.detail;
  } catch {
    /* non-JSON error body — keep statusText */
  }
  return new ApiError(res.status, detail);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  return fetchJson<T>(`${API_BASE}${path}`, init);
}

/** Fetch a backend URL as given (one the backend handed out, such as `mesh_url`), with
 * the same credentials and error mapping as every other API call. */
async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    ...init,
  });
  if (!res.ok) throw await apiError(res);
  // 204/empty bodies → undefined; callers that expect a body type won't hit this.
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  // --- setup (first-run wizard) ---
  /** GET /api/setup/status — unauthenticated; true until the first admin exists. */
  setupStatus(): Promise<SetupStatus> {
    return request<SetupStatus>("/setup/status");
  },

  /** POST /api/setup/bootstrap — creates the first admin account and logs it in
   * (sets the session cookie, same as login). Throws ApiError(409) if setup has
   * already been completed. */
  async bootstrap(username: string, password: string): Promise<User> {
    const body = await request<{ user: User }>("/setup/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    return body.user;
  },

  // --- auth ---
  async login(username: string, password: string): Promise<User> {
    const body = await request<{ user: User }>("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    return body.user;
  },

  logout(): Promise<void> {
    return request<void>("/auth/logout", { method: "POST" });
  },

  /** GET /api/auth/me — resolves to the user, or throws ApiError(401) if not authed. */
  me(): Promise<User> {
    return request<User>("/auth/me");
  },

  /** GET /api/auth/providers — public; enabled OIDC providers for <Login> to render. */
  listAuthProviders(): Promise<AuthProvider[]> {
    return request<AuthProvider[]>("/auth/providers");
  },

  /** URL for GET /api/auth/login/{provider_id} -- a full-page navigation
   * (`window.location.href = ...`), never a fetch: it's a server redirect to
   * the identity provider, not a JSON response. */
  loginUrl(providerId: string): string {
    return `${API_BASE}/auth/login/${encodeURIComponent(providerId)}`;
  },

  // --- config / session ---
  getConfig(): Promise<ConfigResponse> {
    return request<ConfigResponse>("/config");
  },

  /** GET /api/commands — the slash commands the chat composer offers. */
  listCommands(): Promise<CommandListResponse> {
    return request<CommandListResponse>("/commands");
  },

  createSession(profile?: string, bindSeq?: number): Promise<SessionResponse> {
    const body: CreateSessionRequest = { bind_seq: bindSeq };
    if (profile) body.profile = profile;
    return request<SessionResponse>("/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  },

  // --- chat turn ---
  sendMessage(body: ChatMessageRequest): Promise<ChatMessageResponse> {
    return request<ChatMessageResponse>("/chat/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  },

  /** A turn's state, for a client that lost track of it (stream reconnect, POST network
   * failure). Read once at those moments; `turn_done` is the normal path. */
  getTurn(turnId: string): Promise<TurnStateResponse> {
    return request<TurnStateResponse>(`/chat/turns/${encodeURIComponent(turnId)}`);
  },

  // --- uploads ---
  uploadFile(file: File): Promise<UploadDescriptor> {
    const form = new FormData();
    form.append("file", file, file.name);
    return request<UploadDescriptor>("/uploads", { method: "POST", body: form });
  },

  // --- history ---
  getRecentConversations(limit = 20): Promise<ConversationHistoryResponse> {
    return request<ConversationHistoryResponse>(`/conversations/recent?limit=${limit}`);
  },

  /** Rebind the session to a past conversation; the next chat turn continues it. */
  resumeConversation(conversationId: string, bindSeq?: number): Promise<ConversationDetailResponse> {
    const body: ConversationResumeRequest = { bind_seq: bindSeq };
    return request<ConversationDetailResponse>(
      `/conversations/${encodeURIComponent(conversationId)}/resume`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
  },

  renameConversation(conversationId: string, title: string): Promise<ConversationSummary> {
    return request<ConversationSummary>(`/conversations/${encodeURIComponent(conversationId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
  },

  /** Soft delete: the conversation drops out of `getRecentConversations`. */
  deleteConversation(conversationId: string): Promise<void> {
    return request<void>(`/conversations/${encodeURIComponent(conversationId)}`, {
      method: "DELETE",
    });
  },

  /** GET an artifact's `mesh_url`: the MeshViewer props, converted on first request. */
  meshProps(meshUrl: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
    return fetchJson<Record<string, unknown>>(meshUrl, { signal });
  },

  /** URL for an artifact's bytes; used directly as an <img>/<embed> src or fetch
   * target. The backend's `content_url` when it sent one (conversation-scoped, so it
   * keeps working when another tab rebinds the shared session), else the older
   * session-scoped route. */
  artifactContentUrl(artifact: Pick<ArtifactMeta, "artifact_id" | "content_url">): string {
    return (
      artifact.content_url || `${API_BASE}/artifacts/${encodeURIComponent(artifact.artifact_id)}/content`
    );
  },

  // --- interactions (mid-execution user approval) ---
  /** GET /api/interactions?state=pending — the user's pending requests, oldest first. */
  listPendingInteractions(): Promise<Interaction[]> {
    return request<Interaction[]>("/interactions?state=pending");
  },

  /** POST /api/interactions/{id}. Resolves with the record either way: the resolved one
   * on success, or (409) the one that was already resolved -- another tab answered, it
   * expired, or the agent stopped waiting -- so the card can show what happened. */
  async answerInteraction(id: string, decision: "accept" | "decline"): Promise<Interaction> {
    const res = await fetch(`${API_BASE}/interactions/${encodeURIComponent(id)}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    if (res.ok || res.status === 409) return (await res.json()) as Interaction;
    throw await apiError(res);
  },
};
