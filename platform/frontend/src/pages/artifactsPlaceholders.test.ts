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

/* The placeholder artifacts' files: each points at its viewer sample, and
 * with no samples (a production build) each says it has no file, so the page
 * offers no viewer or Download that would fail. */
import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { samplesAt } from "./artifactSamples";
import { placeholderArtifacts } from "./artifactsPlaceholders";

const NOW = Date.UTC(2026, 11, 14);
const SAMPLES = {
  ifc: "/s/model.ifc",
  json: "/s/results.json",
  pdf: "/s/report.pdf",
  vtk: "/s/part.vtk",
  stl: "/s/part.stl",
  mesh: { baseUrl: "/s/mesh" },
};

test("with samples, every placeholder has a file of its own kind", () => {
  const byName = new Map(placeholderArtifacts(NOW, SAMPLES).map((a) => [a.name, a]));

  assert.equal(byName.get("plant_rc7.ifc")?.content_url, "/s/model.ifc");
  assert.equal(byName.get("modal_results.json")?.content_url, "/s/results.json");
  assert.equal(byName.get("facility_requirements.pdf")?.content_url, "/s/report.pdf");
  assert.equal(byName.get("fuel_assy_mesh.vtk")?.content_url, "/s/part.vtk");
  assert.equal(byName.get("spacer_bracket.stl")?.content_url, "/s/part.stl");
  assert.deepEqual(byName.get("spacer_bracket.stl")?.json_body, { baseUrl: "/s/mesh" });
  // Both meshes open in the mesh viewer
  assert.equal(byName.get("fuel_assy_mesh.vtk")?.render_hint, "mesh");
  assert.deepEqual(byName.get("fuel_assy_mesh.vtk")?.json_body, { baseUrl: "/s/mesh" });
  for (const artifact of byName.values()) assert.equal(artifact.no_file, undefined, artifact.name);
});

test("with no samples, every placeholder says it has no file", () => {
  for (const artifact of placeholderArtifacts(NOW, {})) {
    assert.equal(artifact.no_file, true, artifact.name);
    assert.equal(artifact.content_url, undefined, artifact.name);
  }
});

test("the default samples are the bundled ones in this build", () => {
  // Tests run as a dev build, so the shared samples are there.
  for (const artifact of placeholderArtifacts(NOW)) assert.ok(artifact.content_url, artifact.name);
});

test("samplesAt names each sample under the folder, and points the mesh viewer at its VTP folder", () => {
  const samples = samplesAt("/e2e/samples", { datasetId: "d", baseUrl: "/api/artifacts/mesh/d" });

  assert.equal(samples.ifc, "/e2e/samples/model.ifc");
  assert.equal(samples.pdf, "/e2e/samples/report.pdf");
  assert.equal(samples.vtk, "/e2e/samples/part.vtk");
  assert.deepEqual(samples.mesh, { datasetId: "d", baseUrl: "/e2e/samples/mesh" });
});

test("a production build has no samples", async () => {
  vi.stubEnv("DEV", false);
  vi.resetModules();
  try {
    const { artifactSamples } = await import("./artifactSamples");
    assert.deepEqual(artifactSamples, {});
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
