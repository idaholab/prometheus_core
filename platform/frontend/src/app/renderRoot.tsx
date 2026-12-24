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

import { StrictMode, type ReactNode } from "react";
import type { Root } from "react-dom/client";

/**
 * Render a page's tree into its root, inside StrictMode.
 *
 * StrictMode (dev only) mounts every component twice, to show effects that
 * don't clean up. It was off from May 2026 because the old Chainlit client
 * loaded twice; the startup calls are idempotent now (see LayoutApp), RTK
 * Query shares one request between both mounts, and an effect that fetches
 * cancels its request in the cleanup, so each loads once.
 */
export function renderRoot(root: Pick<Root, "render">, tree: ReactNode): void {
  root.render(<StrictMode>{tree}</StrictMode>);
}
