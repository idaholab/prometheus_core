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

/* The mesh viewer gives its vtk.js canvas the app theme's background and edge
 * color, not the OS theme's. The viewer is replaced by a stub, since jsdom has no WebGL. */
import { act, render, waitFor } from "@testing-library/react";
import { forwardRef, useImperativeHandle } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const setBackground = vi.hoisted(() => vi.fn());
const setEdgeColor = vi.hoisted(() => vi.fn());

// The OS reports dark, so a viewer that read the OS instead of the app theme would start dark.
vi.stubGlobal("matchMedia", (query: string) => ({
  matches: true,
  media: query,
  addEventListener() {},
  removeEventListener() {},
}));

vi.mock("./MeshViewer", () => ({
  default: forwardRef<object>(function StubViewer(_props, ref) {
    useImperativeHandle(ref, () => ({
      setBackground,
      setEdgeColor,
      loadTimestep: async () => {},
      applyVariableColoring: () => [0, 1],
      clearVariableColoring() {},
      setColorPreset() {},
      setScalarRange() {},
      resetCamera() {},
      getEngine: () => null,
    }));
    return <div />;
  }),
}));

import { MeshViewerElement } from "./MeshViewerElement";

const DARK = [0.08, 0.08, 0.12];
const LIGHT = [0.91, 0.91, 0.94];

const renderMesh = () =>
  render(
    <MeshViewerElement element={{ type: "custom", name: "MeshViewer", props: { datasetId: "mesh" } }} />,
  );

const lastBackground = () => setBackground.mock.calls.at(-1)?.[0];

beforeEach(() => {
  setBackground.mockClear();
  setEdgeColor.mockClear();
});

afterEach(() => {
  document.documentElement.removeAttribute("data-theme");
});

test("with Light chosen on a dark OS, the canvas starts light", async () => {
  document.documentElement.setAttribute("data-theme", "light");
  renderMesh();
  await waitFor(() => expect(lastBackground()).toEqual(LIGHT));
  expect(setBackground).not.toHaveBeenCalledWith(DARK);
  expect(setEdgeColor.mock.calls.at(-1)?.[0]).toEqual([0.08, 0.1, 0.14]);
});

test("a switch of the app theme changes the canvas background", async () => {
  document.documentElement.setAttribute("data-theme", "light");
  renderMesh();
  await waitFor(() => expect(lastBackground()).toEqual(LIGHT));

  await act(async () => {
    document.documentElement.setAttribute("data-theme", "dark");
  });

  await waitFor(() => expect(lastBackground()).toEqual(DARK));
});
