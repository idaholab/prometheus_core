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

/** The loader markup index.html put in #root, kept for StartupLoader (./startupLoader.tsx). */
let markup = "";

/** Keeps the loader markup in `root`. Call before React first renders into it. */
export function keepStartupLoader(root: HTMLElement): void {
  markup = root.innerHTML;
}

/** The kept markup, or "" when none was kept (tests, dev harness pages). */
export function startupLoaderMarkup(): string {
  return markup;
}
