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

import { useState } from "react";

/**
 * The first of `candidates` that hasn't failed to load, and the handler that
 * marks it failed so the next one is tried. Undefined once none is left, for
 * the caller's default mark. The sidebar and the chat's assistant mark share
 * it, so a broken logo falls through the same way in both. Key the caller by
 * the list, so a new list gets a fresh try.
 */
export function useLogoFallback(candidates: readonly string[]): { src?: string; onError: () => void } {
  const [failed, setFailed] = useState<string[]>([]);
  const src = candidates.find((url) => !failed.includes(url));
  return { src, onError: () => src && setFailed((f) => [...f, src]) };
}
