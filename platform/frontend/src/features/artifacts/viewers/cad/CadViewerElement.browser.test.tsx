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

/* The CAD viewer's Parts panel in the Artifacts panel, with the app's CSS: what jsdom can't
 * show, whether a long part tree stays inside the viewer and scrolls. The panel lifts every
 * max-h-* class beneath it (ArtifactViewerBody.tsx), so only a bound it cannot lift holds.
 * The scene and the loader are stubs: no WebGL or wasm is needed to lay out the tree. */
import { render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { ArtifactViewerBody } from "@/features/artifacts/ArtifactViewerBody";
import type { CadModel } from "./cadModel";
import { CadViewerElement } from "./CadViewerElement";

vi.mock("./CadScene", () => ({
  CadScene: vi.fn(function () {
    return {
      setModel() {},
      fit() {},
      setProjection() {},
      setVisible() {},
      setBackground() {},
      dispose() {},
    };
  }),
}));

/** A bracket with 60 named parts: far more rows than the panel's height holds. */
const LONG_TREE: CadModel = {
  format: "step",
  root: {
    name: "assembly",
    meshes: [],
    children: [{ name: "bracket", meshes: Array.from({ length: 60 }, (_, i) => i), children: [] }],
  },
  meshes: Array.from({ length: 60 }, (_, i) => ({
    name: `part-${String(i + 1).padStart(2, "0")}`,
    color: null,
    positions: new Float32Array(9),
    normals: null,
    indices: new Uint32Array(3),
  })),
};

vi.mock("./occtLoader", () => ({ occtLoader: { load: async () => LONG_TREE } }));

const FILE_URL = "/api/artifacts/cad-1/content";
const FILENAME = "assembly.step";

afterEach(() => vi.unstubAllGlobals());

// Behavior: in the Artifacts panel (416 px wide), the open Parts list of a long assembly
// ends inside the viewer and scrolls, instead of running past the viewer's bottom edge.
test("in the Artifacts panel a long Parts list stays inside the viewer and scrolls", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => new Response(new Uint8Array([1, 2, 3]))),
  );
  render(
    <div style={{ width: 416, height: 600, display: "flex", flexDirection: "column" }}>
      <ArtifactViewerBody
        artifact={{
          artifact_id: "cad-1",
          name: FILENAME,
          mime_type: "model/step",
          description: "A bracket assembly",
          tags: [],
          render_hint: "cad",
          content_url: FILE_URL,
        }}
      />
    </div>,
  );

  // Below 600 px wide the Parts panel starts closed.
  const toggle = await screen.findByRole("button", { name: "Parts", expanded: false });
  await userEvent.click(toggle);

  const region = document.getElementById(toggle.getAttribute("aria-controls") ?? "") as HTMLElement;
  expect(region, "the open toggle names its tree region").not.toBeNull();
  const root = screen.getByRole("img", { name: `${FILENAME} 3D view` }).parentElement as HTMLElement;
  const box = region.getBoundingClientRect();
  const card = root.getBoundingClientRect();
  expect(card.height, "the viewer fills the panel's height").toBeGreaterThan(500);
  expect(box.top).toBeGreaterThanOrEqual(card.top - 1);
  expect(box.bottom, "the Parts list ends inside the viewer").toBeLessThanOrEqual(card.bottom + 1);

  expect(region.scrollHeight, "the long tree overflows its region").toBeGreaterThan(region.clientHeight);
  region.scrollTop = 200;
  expect(region.scrollTop, "the region scrolls").toBeGreaterThan(0);
});

// Behavior: Fullscreen puts the viewer itself in fullscreen and presses the button; pressing
// it again leaves fullscreen and releases the button.
test("Fullscreen fills the screen with the viewer, and pressing it again puts the viewer back in the page", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => new Response(new Uint8Array([1, 2, 3]))),
  );
  render(
    <CadViewerElement
      element={{ type: "custom", name: "CadViewer", props: { fileUrl: FILE_URL, filename: FILENAME } }}
    />,
  );
  const button = await screen.findByRole("button", { name: "Fullscreen" });
  const root = screen.getByRole("img", { name: `${FILENAME} 3D view` }).parentElement as HTMLElement;
  expect(button).not.toHaveAttribute("aria-pressed");

  await userEvent.click(button);

  await expect.poll(() => document.fullscreenElement).toBe(root);
  await expect.poll(() => button.getAttribute("aria-pressed")).toBe("true");
  expect(root.getBoundingClientRect().width, "the viewer fills the screen").toBe(window.innerWidth);

  await userEvent.click(button);

  await expect.poll(() => document.fullscreenElement).toBeNull();
  await expect.poll(() => button.getAttribute("aria-pressed")).toBeNull();
});
