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

/* The registry loads the IFC and mesh viewers eagerly in dev, and their engines need WebGL
 * and WASM, which Node lacks: both modules are replaced by stubs. */
import assert from "node:assert/strict";
import { test, vi } from "vitest";

vi.mock("./viewers/ifc/IFCViewerElement", () => ({ default: () => null }));
vi.mock("./viewers/mesh/MeshViewerElement", () => ({ default: () => null }));

import { classifyElement, VIEWER_REGISTRY } from "./elements.ts";
import { HtmlViewerElement } from "./viewers/HtmlViewerElement";

test("an HtmlViewer element classifies as html and the registry renders it with HtmlViewerElement", () => {
  const kind = classifyElement({ type: "custom", name: "HtmlViewer" });

  assert.equal(kind, "html");
  assert.equal(VIEWER_REGISTRY[kind], HtmlViewerElement);
});

test("a CadViewer element classifies as cad and the registry has a viewer for it", () => {
  const kind = classifyElement({ type: "custom", name: "CadViewer" });

  assert.equal(kind, "cad");
  // Which component it is shows only when the lazy entry renders: elements.dom.test.tsx.
  assert.ok(VIEWER_REGISTRY[kind], "the registry has a cad viewer");
});
