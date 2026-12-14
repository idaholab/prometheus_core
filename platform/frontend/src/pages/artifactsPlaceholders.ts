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

/* Placeholder artifacts for the Artifacts page, from Figma K.1. Created
 * minutes to weeks before `now`, so the cards show "40m ago" as well as dates.
 * Real artifacts come from the backend once it lists them across
 * conversations; delete this file then. */
import type { LibraryArtifact } from "@/features/artifacts";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const KB = 1024;
const MB = 1024 * KB;

const VANCE = "Dr. A. Vance";
const ORTIZ = "M. Ortiz";

const at = (now: number, ago: number) => new Date(now - ago).toISOString();

export const placeholderArtifacts = (now: number): LibraryArtifact[] => [
  {
    artifact_id: "ART-20934",
    name: "modal_results.json",
    mime_type: "application/json",
    description: "Modal analysis results",
    tags: [],
    render_hint: "json",
    size_bytes: 1.2 * MB,
    origin: { kind: "job", jobId: "JOB-4034", agent: "Structural Analysis Agent v0.9" },
    started_by: VANCE,
    created_at: at(now, 40 * MINUTE),
  },
  {
    artifact_id: "ART-20931",
    name: "plant_rc7.ifc",
    mime_type: null,
    description: "3D facility model",
    tags: [],
    render_hint: "ifc",
    size_bytes: 24.8 * MB,
    origin: { kind: "job", jobId: "JOB-4033", agent: "BIM & Layout Agent v1.2" },
    started_by: VANCE,
    created_at: at(now, 2 * HOUR),
  },
  {
    artifact_id: "ART-20927",
    name: "fuel_assy_mesh.vtk",
    mime_type: null,
    description: "Fuel assembly mesh",
    tags: [],
    render_hint: "mesh",
    size_bytes: 12.4 * MB,
    origin: { kind: "job", jobId: "JOB-4032", agent: "Mesh Generator v1.8" },
    started_by: VANCE,
    created_at: at(now, 3 * HOUR),
  },
  {
    artifact_id: "ART-20902",
    name: "sizing.json",
    mime_type: "application/json",
    description: "System sizing",
    tags: [],
    render_hint: "json",
    size_bytes: 14 * KB,
    origin: { kind: "upload", by: VANCE },
    started_by: VANCE,
    created_at: at(now, 15 * DAY),
  },
  {
    artifact_id: "ART-20901",
    name: "facility_requirements.pdf",
    mime_type: "application/pdf",
    description: "Facility specification",
    tags: [],
    render_hint: "pdf",
    size_bytes: 2.1 * MB,
    origin: { kind: "upload", by: ORTIZ },
    started_by: ORTIZ,
    created_at: at(now, 15 * DAY + HOUR),
  },
  {
    artifact_id: "ART-20874",
    name: "mesh_quality_report.pdf",
    mime_type: "application/pdf",
    description: "Mesh quality report",
    tags: [],
    render_hint: "pdf",
    size_bytes: 860 * KB,
    origin: { kind: "job", jobId: "JOB-4028", agent: "Report Writer v0.9" },
    started_by: VANCE,
    created_at: at(now, 27 * DAY),
  },
  {
    artifact_id: "ART-20873",
    name: "geometry_report.json",
    mime_type: "application/json",
    description: "Geometry check",
    tags: [],
    render_hint: "json",
    size_bytes: 38 * KB,
    origin: { kind: "job", jobId: "JOB-4028", agent: "Geometry Validator v1.1" },
    started_by: VANCE,
    created_at: at(now, 27 * DAY + HOUR),
  },
];
