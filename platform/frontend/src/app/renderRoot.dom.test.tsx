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

/* The app and the viewer playground render through renderRoot, so StrictMode's
 * double mount (dev only) shows effects that don't clean up. */

import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { renderRoot } from "./renderRoot.tsx";

test("renderRoot mounts the tree inside StrictMode", () => {
  let mounts = 0;
  function Probe() {
    useEffect(() => {
      mounts += 1;
    }, []);
    return <p>probe</p>;
  }

  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => renderRoot(root, <Probe />));

  expect(container.textContent).toBe("probe");
  // StrictMode runs each effect, its cleanup, then the effect again
  expect(mounts).toBe(2);
  act(() => root.unmount());
});
