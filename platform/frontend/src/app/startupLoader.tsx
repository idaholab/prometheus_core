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
 * The loader that shows while the app starts. It is plain HTML and CSS inside
 * index.html's #root, so it paints before any JavaScript. React's first render
 * clears #root, and that render is the router waiting for the sign-in checks
 * (app/guards.ts), so the router shows this copy of the same markup until the
 * first screen, or the error page, replaces it.
 */
import { useState, type CSSProperties } from "react";
import { startupLoaderMarkup } from "./startupLoaderMarkup";

/** The kept loader (main.tsx keeps it), or nothing when none was kept. */
export function StartupLoader() {
  // The CSS animations restart when the markup is put back, so every delay in
  // index.html adds --t: minus the time since the page started loading, which
  // is when the original began. The constellation and the 4 s and 15 s
  // messages carry on where they were.
  const [elapsed] = useState(() => performance.now());
  const markup = startupLoaderMarkup();
  if (!markup) return null;
  return (
    <div
      style={{ display: "contents", "--t": `${-elapsed / 1000}s` } as CSSProperties}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
