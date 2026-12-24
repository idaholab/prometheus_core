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

import type { User } from "@/lib/api/types";

/**
 * Whether the user runs the deployment: the backend's "admin" role. The one
 * rule for it, used by the Org settings route guard, its sidebar entry and its
 * PLATFORM tabs. There is a single org for now, so the platform admin is also
 * the only org admin; when org roles arrive, the org tabs get their own rule.
 */
export function isPlatformAdmin(user: User | null): boolean {
  return user?.role === "admin";
}
