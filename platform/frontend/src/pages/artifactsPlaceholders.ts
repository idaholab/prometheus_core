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

/* Placeholder artifacts for the Artifacts page, from Figma K.1, plus an STL.
 * Their lineage agrees both ways (an input's used_by and produced match its
 * outputs' made_from and jobs), so the family tree (K.2) reads the same from
 * any artifact.
 * The VTK and the STL open in the mesh viewer. Created minutes to weeks before `now`, so the
 * cards show "40m ago" as well as dates. Each one's file is a shared viewer
 * sample (artifactSamples.ts), so its viewer and Download work on real bytes.
 * Real artifacts come from the backend once it lists them across
 * conversations; delete this file then. */
import type { LibraryArtifact } from "@/features/artifacts";
import { artifactSamples, type ArtifactSampleUrls } from "./artifactSamples";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const KB = 1024;
const MB = 1024 * KB;

const VANCE = "Dr. A. Vance";
const ORTIZ = "M. Ortiz";
const REVIEWERS = "Reviewers · MARVEL";

const at = (now: number, ago: number) => new Date(now - ago).toISOString();

/** Where a placeholder's bytes come from: a sample's URL, or no file at all (a production build). */
function file(url: string | undefined): Pick<LibraryArtifact, "content_url" | "no_file"> {
  return url ? { content_url: url } : { no_file: true };
}

const MARVEL = { scope: "Project · MARVEL", stored_in: "DeepLynx · MARVEL files" };

// The artifacts' lineage names each other by these.
const MODAL = { artifact_id: "ART-20934", name: "modal_results.json" };
const PLANT = { artifact_id: "ART-20931", name: "plant_rc7.ifc" };
const MESH = { artifact_id: "ART-20927", name: "fuel_assy_mesh.vtk" };
const SIZING = { artifact_id: "ART-20902", name: "sizing.json" };
const REQUIREMENTS = { artifact_id: "ART-20901", name: "facility_requirements.pdf" };
const QUALITY = { artifact_id: "ART-20874", name: "mesh_quality_report.pdf" };
const GEOMETRY = { artifact_id: "ART-20873", name: "geometry_report.json" };
const BRACKET = { artifact_id: "ART-20925", name: "spacer_bracket.stl" };

/** The placeholders, with their files from `samples` (the shared viewer samples by default). */
export const placeholderArtifacts = (
  now: number,
  samples: ArtifactSampleUrls = artifactSamples,
): LibraryArtifact[] => [
  {
    artifact_id: "ART-20934",
    ...file(samples.json),
    name: "modal_results.json",
    mime_type: "application/json",
    description: "Modal analysis results",
    tags: [],
    render_hint: "json",
    size_bytes: 1.2 * MB,
    origin: {
      kind: "job",
      jobId: "JOB-4034",
      agent: "Structural Analysis Agent v0.9",
      step: 1,
      parameters: "Ansys MAPDL · modal, 12 modes",
      image: "img 9b07…e3d4",
      duration: "38m 05s",
    },
    started_by: VANCE,
    created_at: at(now, 40 * MINUTE),
    details: { format: "JSON · modal analysis results", checksum: "sha256 b41d…09e2", ...MARVEL },
    lineage: { made_from: [PLANT], used_by: [], produced: [] },
    review: {
      status: "pending",
      checkpoint: "CKP-8852",
      assigned_to: REVIEWERS,
      raised_at: at(now, 40 * MINUTE),
    },
  },
  {
    artifact_id: "ART-20931",
    ...file(samples.ifc),
    name: "plant_rc7.ifc",
    mime_type: null,
    description: "3D facility model",
    tags: [],
    render_hint: "ifc",
    size_bytes: 24.8 * MB,
    origin: {
      kind: "job",
      jobId: "JOB-4033",
      agent: "BIM & Layout Agent v1.2",
      step: 2,
      parameters: "grid 0.5 m · clearance 1.5 m",
      image: "img 4f2a…9c1e",
      duration: "11m 42s",
    },
    started_by: VANCE,
    created_at: at(now, 2 * HOUR),
    details: { format: "IFC 4 · building model", checksum: "sha256 7c1e…a04f", ...MARVEL },
    lineage: {
      made_from: [REQUIREMENTS, SIZING],
      used_by: [{ jobId: "JOB-4034", label: "Structural Analysis" }],
      produced: [{ ...MODAL, pending: true }],
    },
    review: { status: "approved", checkpoint: "CKP-8850", by: ORTIZ, at: at(now, 2 * HOUR - 22 * MINUTE) },
  },
  {
    artifact_id: "ART-20927",
    ...file(samples.vtk),
    name: "fuel_assy_mesh.vtk",
    mime_type: null,
    description: "Fuel assembly mesh",
    tags: [],
    // The backend tags VTK as a mesh. Until there's a mesh sample of its own,
    // the viewer shows the shared one (the bracket).
    render_hint: "mesh",
    json_body: samples.mesh,
    size_bytes: 12.4 * MB,
    origin: { kind: "job", jobId: "JOB-4032", agent: "Mesh Generator v1.8" },
    started_by: VANCE,
    created_at: at(now, 3 * HOUR),
    details: { format: "VTK · unstructured grid", checksum: "sha256 3a90…c7d1", ...MARVEL },
    lineage: { made_from: [SIZING], used_by: [], produced: [] },
    review: {
      status: "pending",
      checkpoint: "CKP-8851",
      assigned_to: REVIEWERS,
      raised_at: at(now, 3 * HOUR),
    },
  },
  {
    ...BRACKET,
    ...file(samples.stl),
    mime_type: "model/stl",
    description: "Spacer bracket",
    tags: [],
    render_hint: "mesh",
    json_body: samples.mesh,
    size_bytes: 7.3 * KB,
    origin: { kind: "job", jobId: "JOB-4031", agent: "CAD Export Agent v0.4" },
    started_by: VANCE,
    created_at: at(now, 5 * HOUR),
    details: { format: "STL · binary triangle mesh", checksum: "sha256 5b2e…d940", ...MARVEL },
    lineage: { made_from: [SIZING], used_by: [], produced: [] },
    review: { status: "approved", checkpoint: "CKP-8849", by: ORTIZ, at: at(now, 4 * HOUR) },
  },
  {
    artifact_id: "ART-20902",
    ...file(samples.json),
    name: "sizing.json",
    mime_type: "application/json",
    description: "System sizing",
    tags: [],
    render_hint: "json",
    size_bytes: 14 * KB,
    origin: { kind: "upload", by: VANCE },
    started_by: VANCE,
    created_at: at(now, 15 * DAY),
    details: { format: "JSON · system sizing", checksum: "sha256 e85f…12ab", ...MARVEL },
    lineage: {
      made_from: [],
      used_by: [
        { jobId: "JOB-4033", label: "BIM & Layout" },
        { jobId: "JOB-4032", label: "Mesh Generation" },
        { jobId: "JOB-4031", label: "CAD Export" },
      ],
      produced: [PLANT, { ...MESH, pending: true }, BRACKET],
    },
    review: { status: "uploaded" },
  },
  {
    artifact_id: "ART-20901",
    ...file(samples.pdf),
    name: "facility_requirements.pdf",
    mime_type: "application/pdf",
    description: "Facility specification",
    tags: [],
    render_hint: "pdf",
    size_bytes: 2.1 * MB,
    origin: { kind: "upload", by: ORTIZ },
    started_by: ORTIZ,
    created_at: at(now, 15 * DAY + HOUR),
    details: { format: "PDF · facility specification", checksum: "sha256 90cc…4b7e", ...MARVEL },
    lineage: { made_from: [], used_by: [{ jobId: "JOB-4033", label: "BIM & Layout" }], produced: [PLANT] },
    review: { status: "uploaded" },
  },
  {
    artifact_id: "ART-20874",
    ...file(samples.pdf),
    name: "mesh_quality_report.pdf",
    mime_type: "application/pdf",
    description: "Mesh quality report",
    tags: [],
    render_hint: "pdf",
    size_bytes: 860 * KB,
    origin: { kind: "job", jobId: "JOB-4028", agent: "Report Writer v0.9" },
    started_by: VANCE,
    created_at: at(now, 27 * DAY),
    details: { format: "PDF · report", checksum: "sha256 51f2…aa30", ...MARVEL },
    lineage: { made_from: [GEOMETRY], used_by: [], produced: [] },
    review: { status: "approved", checkpoint: "CKP-8811", by: ORTIZ, at: at(now, 26 * DAY) },
  },
  {
    artifact_id: "ART-20873",
    ...file(samples.json),
    name: "geometry_report.json",
    mime_type: "application/json",
    description: "Geometry check",
    tags: [],
    render_hint: "json",
    size_bytes: 38 * KB,
    origin: { kind: "job", jobId: "JOB-4027", agent: "Geometry Validator v1.1" },
    started_by: VANCE,
    created_at: at(now, 27 * DAY + HOUR),
    details: { format: "JSON · geometry check", checksum: "sha256 c03b…7f18", ...MARVEL },
    lineage: {
      made_from: [],
      used_by: [{ jobId: "JOB-4028", label: "Mesh Quality Report" }],
      produced: [QUALITY],
    },
    review: { status: "approved", checkpoint: "CKP-8810", by: VANCE, at: at(now, 27 * DAY) },
  },
];
