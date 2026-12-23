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

/* The viewer registry: a lazy entry renders the viewer module it names. The CAD
 * viewer loads occt-import-js (WASM) and three.js, so a stub stands in for it. */
import { Suspense } from "react";
import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { VIEWER_REGISTRY } from "./elements";

vi.mock("./viewers/cad/CadViewerElement", () => ({
  default: () => <output aria-label="Stub CAD viewer" />,
}));

test("the registry's cad entry renders the lazy CAD viewer element", async () => {
  const Viewer = VIEWER_REGISTRY.cad;
  if (!Viewer) throw new Error("the registry has no cad viewer");

  render(
    <Suspense fallback={null}>
      <Viewer element={{ type: "custom", name: "CadViewer" }} />
    </Suspense>,
  );

  expect(await screen.findByRole("status", { name: "Stub CAD viewer" })).toBeInTheDocument();
});
