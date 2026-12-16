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

/* The files behind the Artifacts page's placeholder artifacts: the shared
 * viewer samples (e2e/samples), so the viewers and Download work on real bytes.
 * Dev builds only: a production build has none, so its placeholders show the
 * no-file state. Delete this file with artifactsPlaceholders.ts once the
 * backend lists artifacts. */

/** The sample file for each kind of placeholder. All are unset in a production build. */
export interface ArtifactSampleUrls {
  ifc?: string;
  json?: string;
  pdf?: string;
  vtk?: string;
  stl?: string;
  /** The mesh viewer's props, with `baseUrl` pointing at the bundled VTP. */
  mesh?: Record<string, unknown>;
}

/**
 * The dev server serves files from the project's own folder at their path
 * from its root, so `/e2e/samples/model.ifc` is the IFC sample. A production
 * build has no such path, and nothing here is imported, so it ships none of
 * the sample files (a `?url` import would copy them into dist even unused).
 */
const SAMPLES_PATH = "/e2e/samples";

/** The samples, served from `base` (the dev server's sample folder in a dev build). */
export function samplesAt(base: string, meshBody: Record<string, unknown>): ArtifactSampleUrls {
  return {
    ifc: `${base}/model.ifc`,
    json: `${base}/results.json`,
    pdf: `${base}/report.pdf`,
    vtk: `${base}/part.vtk`,
    stl: `${base}/part.stl`,
    // The viewer loads `${baseUrl}/${filename}`: point it at the VTP's folder.
    mesh: { ...meshBody, baseUrl: `${base}/mesh` },
  };
}

let samples: ArtifactSampleUrls = {};
if (import.meta.env.DEV) {
  const { default: meshBody } = await import("@viewer-samples/mesh/json_body.json");
  samples = samplesAt(SAMPLES_PATH, meshBody);
}

/** The samples in a dev build; none in a production build. */
export const artifactSamples: ArtifactSampleUrls = samples;
