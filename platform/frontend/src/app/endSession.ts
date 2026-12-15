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
 * What every end of a session does, in one place: logging out, the event
 * stream finding the session gone, and a 401 from a server-data request.
 */
import { setCurrentUser } from "@/features/auth";
import { chatStore } from "@/features/chat";
import { approvalStore } from "@/features/user-approval";
import { baseApi, newSessionEpoch } from "@/lib/api/baseApi";
import { appStore } from "@/lib/api/store";
import { eventStream } from "@/lib/api/stream";

/**
 * - `"logout"`: the user signed out. Chat forgets this tab's conversation, so
 *   the next user can't resume it.
 * - `"lost"`: the session expired. Chat keeps the conversation, so signing back
 *   in resumes it.
 */
export type SessionEnd = "logout" | "lost";

/**
 * End the session, then `leave` (navigate to Login). The server-data cache is
 * dropped either way, so the next user in this tab never sees the previous
 * one's lists. That happens after leaving: a reset makes every mounted query
 * fetch again, and on the old page that request would come back 401. It also
 * happens when `leave` throws, whose error still reaches the caller.
 * Branding isn't reset: it belongs to the org and project, not to whoever
 * signed in, so it stays as it was.
 *
 * A request of this session that answers 401 later must not end the next one,
 * so the session epoch moves on at the start and again after the reset: the old
 * page stays mounted while `leave` waits for Login, and can still send one.
 */
export async function endSession(how: SessionEnd, leave: () => void | Promise<void>): Promise<void> {
  newSessionEpoch();
  // The stream belongs to the session, so it closes with it; the next sign-in opens a new one.
  eventStream.stop();
  // Approvals go with it either way: the next sign-in may be another user, and the
  // approval store reloads the pending ones when the next stream opens.
  approvalStore.disconnect();
  approvalStore.clear();
  if (how === "logout") chatStore.clear();
  else chatStore.suspendForReauth();
  setCurrentUser(null);
  try {
    await leave();
  } finally {
    appStore.dispatch(baseApi.util.resetApiState());
    newSessionEpoch();
  }
}
