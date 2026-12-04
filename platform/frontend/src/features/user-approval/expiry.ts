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

import type { Interaction } from "@/lib/api/types";

/** How long after a request was created the card starts telling the user when it
 * auto-declines. Measured from `created_at`, so a page opened late shows it at once. */
export const APPROVAL_EXPIRY_NOTICE_DELAY_MS = 5 * 60 * 1000;

export function formatClock(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

/** Whether the expiry notice should show now, and when it next changes (ms from now). */
export function expiryNotice(
  interaction: Pick<Interaction, "created_at" | "expires_at">,
  now: number,
): { show: boolean; changesInMs: number | null } {
  const created = Date.parse(interaction.created_at);
  const expires = Date.parse(interaction.expires_at);
  // A timeout no longer than the delay shows the notice from the start.
  const at =
    expires - created <= APPROVAL_EXPIRY_NOTICE_DELAY_MS
      ? created
      : created + APPROVAL_EXPIRY_NOTICE_DELAY_MS;
  return now >= at ? { show: true, changesInMs: null } : { show: false, changesInMs: at - now };
}

export function resultLine(interaction: Interaction): string {
  switch (interaction.state) {
    case "accepted":
      return `Accepted by you at ${formatClock(interaction.resolved_at)}`;
    case "declined":
      return `Declined by you at ${formatClock(interaction.resolved_at)}`;
    case "expired":
      return `Expired: auto-declined at ${formatClock(interaction.resolved_at ?? interaction.expires_at)}`;
    case "cancelled":
      return interaction.resolved_by === "system"
        ? "Cancelled: the agent stopped running; this request is no longer pending."
        : "Cancelled: the agent stopped waiting.";
    case "pending":
      return "";
  }
}
