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

/* The types of the custom browser commands in ../../vite.config.ts: stopRequestLog
 * returns the URLs of the requests the page's CSP did not block. */
import "vitest/browser";

declare module "vitest/browser" {
  interface BrowserCommands {
    startRequestLog: (prefix: string) => Promise<void>;
    stopRequestLog: (prefix: string) => Promise<string[]>;
  }
}
