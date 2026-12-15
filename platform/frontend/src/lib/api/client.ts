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
  SetupStatus,
  Interaction,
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
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    ...init,
  });
  if (!res.ok) throw await apiError(res);
  // 204/empty bodies → undefined; callers that expect a body type won't hit this.
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** POST /api/auth/logout. The caller clears client state whatever the result (endSession). */
export function logout(): Promise<void> {
  return request<void>("/auth/logout", { method: "POST" });
}

/** URL for GET /api/auth/login/{provider_id} -- a full-page navigation
 * (`window.location.href = ...`), never a fetch: it's a server redirect to
 * the identity provider, not a JSON response. */
export function loginUrl(providerId: string): string {
  return `${API_BASE}/auth/login/${encodeURIComponent(providerId)}`;
}

/** URL for an artifact's bytes; used directly as an <img>/<embed> src or fetch
 * target. The backend's `content_url` when it sent one (conversation-scoped, so it
 * keeps working when another tab rebinds the shared session), else the older
 * session-scoped route. */
export function artifactContentUrl(artifact: Pick<ArtifactMeta, "artifact_id" | "content_url">): string {
  return artifact.content_url || `${API_BASE}/artifacts/${encodeURIComponent(artifact.artifact_id)}/content`;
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

  /** GET /api/auth/me — resolves to the user, or throws ApiError(401) if not authed. */
  me(): Promise<User> {
    return request<User>("/auth/me");
  },

  /** GET /api/auth/providers — public; enabled OIDC providers for <Login> to render. */
  listAuthProviders(): Promise<AuthProvider[]> {
    return request<AuthProvider[]>("/auth/providers");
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
