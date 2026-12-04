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

/* Placeholder jobs for the Jobs Console, from Figma J.1, J.4 and J.8. Where
 * Figma doesn't draw a job's detail, its steps follow from its card. Started
 * minutes to weeks before `now`, so each date range shows a different list.
 * Real jobs come from the Task Graph once the backend serves them across
 * conversations; delete this file then. */
import type { Job } from "@/features/jobs";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const VANCE = "Dr. A. Vance";

export const placeholderJobs = (now: number): Job[] => [
  {
    id: "JOB-4032",
    title: "Fuel Assembly Mesh Validation",
    status: "needs-input",
    meta: "TH-COUPLED-RC7 · waiting on your approval",
    segments: [{ state: "done" }, { state: "paused" }, { state: "pending" }],
    time: "4m",
    startedAt: now - 9 * MINUTE,
    // Figma J.4
    detail: {
      source: { kind: "workflow", name: "TH-COUPLED-RC7 v1.2.0" },
      startedBy: VANCE,
      started: "Today 11:02",
      waiting: { on: "a review", for: "4m" },
      stages: [
        {
          steps: [
            {
              name: "Mesh generation",
              state: "done",
              agent: "Mesh Generator v1.8",
              status: "38,610 hex cells · artifact fuel_assy_mesh.vtk",
              elapsed: "5m 02s",
            },
            {
              name: "Mesh quality check",
              state: "paused",
              agent: "Mesh Quality Checker v0.6",
              status: "5 of 6 metrics pass · aspect ratio 3.2 (limit 3.0) · checkpoint CKP-8841",
              elapsed: "4m 28s",
            },
            {
              name: "Thermal-hydraulic solve",
              state: "pending",
              agent: "Thermal-Hydraulic Modeler v2.4",
              status: "Starts after CKP-8841 is approved",
            },
          ],
        },
      ],
      artifacts: [{ name: "fuel_assy_mesh.vtk", type: "VTK", step: 1 }],
    },
  },
  {
    id: "JOB-4029",
    title: "Thermal-Hydraulic Solve [RC-7]",
    status: "running",
    meta: "TH-COUPLED-RC7 · Thermal-Hydraulic Modeler v2.4",
    segments: [{ state: "done" }, { state: "done" }, { state: "running", percent: 68 }, { state: "pending" }],
    time: "18m 04s",
    startedAt: now - 18 * MINUTE,
    detail: {
      source: { kind: "workflow", name: "TH-COUPLED-RC7 v1.2.0" },
      startedBy: VANCE,
      started: "Today 10:58",
      stages: [
        {
          steps: [
            {
              name: "Mesh generation",
              state: "done",
              agent: "Mesh Generator v1.8",
              status: "42,198 hex cells · artifact mesh_rc7_assembly.vtk",
              elapsed: "4m 51s",
            },
            {
              name: "Mesh quality check",
              state: "done",
              agent: "Mesh Quality Checker v0.6",
              status: "6 of 6 metrics pass",
              elapsed: "1m 12s",
            },
            {
              name: "Thermal-hydraulic solve",
              state: "running",
              agent: "Thermal-Hydraulic Modeler v2.4 · coupled_solve",
              status: "Iteration 412 of ~600 · residual 2.1e-5",
              elapsed: "12m 01s",
            },
            {
              name: "Report",
              state: "pending",
              agent: "Synthesis Agent · write_report",
              status: "Waiting on the solve",
            },
          ],
        },
      ],
      artifacts: [{ name: "mesh_rc7_assembly.vtk", type: "VTK", step: 1 }],
    },
  },
  {
    id: "JOB-4033",
    title: "Compare SS316 and Alloy 690 corrosion",
    status: "running",
    meta: "CHAT TURN · “Thermal Analysis RC-7”",
    stepsSoFar: 3,
    time: "4m 12s",
    startedAt: now - 4 * MINUTE,
    // Figma J.8
    detail: {
      source: { kind: "chat", name: "Thermal Analysis RC-7" },
      startedBy: VANCE,
      started: "Today 10:42",
      stages: [
        {
          steps: [
            {
              name: "Retrieve Material",
              state: "done",
              agent: "Data Agent · retrieve_material",
              status: "SS316, Alloy 690 · artifact materials.json",
              elapsed: "0m 48s",
            },
            {
              name: "Corrosion (SS316)",
              state: "done",
              agent: "Corrosion Agent · rate_model",
              status: "0.021 mm/yr at 320 °C",
              elapsed: "1m 36s",
            },
            {
              name: "Corrosion (Alloy 690)",
              state: "running",
              agent: "Corrosion Agent · rate_model",
              status: "Fitting rate model",
              elapsed: "1m 40s",
            },
          ],
        },
      ],
      nextStepAfter: 3,
      artifacts: [{ name: "materials.json", type: "JSON", step: 1 }],
    },
  },
  {
    id: "JOB-4031",
    title: "Comprehensive Material Analysis [SS316]",
    status: "running",
    meta: "WORKFLOW comprehensive_material_analysis v1.2.0",
    byStage: true,
    segments: [{ state: "done" }, { state: "running", stepsDone: 1, stepsTotal: 3 }, { state: "pending" }],
    time: "24m 10s",
    startedAt: now - 24 * MINUTE,
    // Figma J.1
    detail: {
      source: { kind: "workflow", name: "comprehensive_material_analysis v1.2.0" },
      startedBy: VANCE,
      started: "Today 10:42",
      stages: [
        {
          steps: [
            {
              name: "Retrieve Material",
              state: "done",
              agent: "Data Agent · retrieve_material",
              status: "SS316 · 14 properties · artifact material_data.json",
              elapsed: "1m 02s",
            },
          ],
        },
        {
          steps: [
            {
              name: "Radiation",
              state: "done",
              agent: "Radiation Agent · dose_rate",
              status: "dose rate 4.1e-3 Gy/h · artifact rad_result.json",
              elapsed: "6m 40s",
            },
            {
              name: "Corrosion",
              state: "running",
              agent: "Corrosion Agent · rate_model",
              status: "Fitting rate model · 2 of 3 temperatures",
              elapsed: "17m 08s",
            },
            {
              name: "Thermal",
              state: "running",
              agent: "Thermal Agent · heat_transfer",
              status: "Solving · 42,198 cells",
              elapsed: "15m 51s",
            },
          ],
          checkpointAfter: "SME review before stage 3",
        },
        {
          steps: [
            {
              name: "Synthesize Report",
              state: "pending",
              agent: "Synthesis Agent · write_report",
              status: "Waiting on stage 2 and the SME review",
            },
          ],
        },
      ],
      artifacts: [
        { name: "material_data.json", type: "JSON", step: 1 },
        { name: "rad_result.json", type: "JSON", step: 2 },
      ],
    },
  },
  {
    id: "JOB-4027",
    title: "Structural FEA · RPV Nozzle",
    status: "failed",
    meta: "STRESS-QUAL-WELD · failed at Load case solve",
    segments: [{ state: "done" }, { state: "failed" }, { state: "pending" }],
    time: "2h ago",
    startedAt: now - 2 * HOUR,
    detail: {
      source: { kind: "workflow", name: "STRESS-QUAL-WELD v2.0.3" },
      startedBy: "M. Ortiz",
      started: "Today 09:14",
      failedAt: "Load case solve",
      stages: [
        {
          steps: [
            {
              name: "Geometry import",
              state: "done",
              agent: "FEA Analyst v2.4 · import_geometry",
              status: "RPV nozzle · 1 body · artifact nozzle_geom.step",
              elapsed: "2m 10s",
            },
            {
              name: "Load case solve",
              state: "failed",
              agent: "FEA Analyst v2.4 · solve_load_case",
              status: "Solver diverged at load step 7 of 12",
              elapsed: "14m 33s",
            },
            {
              name: "Stress report",
              state: "pending",
              agent: "Synthesis Agent · write_report",
              status: "Didn't run",
            },
          ],
        },
      ],
      artifacts: [{ name: "nozzle_geom.step", type: "STEP", step: 1 }],
    },
  },
  {
    id: "JOB-4030",
    title: "Coolant Loop CFD Sweep",
    status: "queued",
    meta: "COOLANT-CFD-D-T · 1st in queue",
    segments: [{ state: "pending" }, { state: "pending" }, { state: "pending" }, { state: "pending" }],
    time: "3m",
    startedAt: now - 3 * MINUTE,
    detail: {
      source: { kind: "workflow", name: "COOLANT-CFD-D-T v1.4.0" },
      startedBy: VANCE,
      started: "Today 11:08",
      stages: [
        {
          steps: [
            {
              name: "Case setup",
              state: "pending",
              agent: "CFD Solver v4.0 · setup_case",
              status: "1st in queue",
            },
            {
              name: "Inlet sweep",
              state: "pending",
              agent: "CFD Solver v4.0 · sweep",
              status: "Not started",
            },
            {
              name: "Delta-T check",
              state: "pending",
              agent: "CFD Solver v4.0 · check_delta_t",
              status: "Not started",
            },
            {
              name: "Report",
              state: "pending",
              agent: "Synthesis Agent · write_report",
              status: "Not started",
            },
          ],
        },
      ],
      artifacts: [],
    },
  },
  {
    id: "JOB-4028",
    title: "Mesh Refinement Pipeline",
    status: "finished",
    meta: "MESH-REFINE · Mesh Generator v1.8",
    segments: [{ state: "done" }, { state: "done" }, { state: "done" }, { state: "done" }],
    time: "32m 10s",
    startedAt: now - 3 * DAY,
    detail: {
      source: { kind: "workflow", name: "MESH-REFINE v2.0.1" },
      startedBy: VANCE,
      started: "Nov 17, 10:42",
      stages: [
        {
          steps: [
            {
              name: "Geometry validation",
              state: "done",
              agent: "Geometry Validator v1.1",
              status: "Watertight · artifact geometry_report.json",
              elapsed: "1m 12s",
            },
            {
              name: "Mesh generation",
              state: "done",
              agent: "Mesh Generator v1.8",
              status: "50,000 cells · artifact mesh_rc7_assembly.vtk",
              elapsed: "6m 45s",
            },
            {
              name: "Mesh quality check",
              state: "done",
              agent: "Mesh Quality Checker v0.6",
              status: "Approved at CKP-8841 by M. Ortiz",
              elapsed: "18m 07s",
            },
            {
              name: "Report",
              state: "done",
              agent: "Report Writer v0.9",
              status: "artifact mesh_quality_report.pdf",
              elapsed: "3m 26s",
            },
          ],
        },
      ],
      artifacts: [
        { name: "geometry_report.json", type: "JSON", step: 1 },
        { name: "mesh_rc7_assembly.vtk", type: "VTK", step: 2 },
        { name: "mesh_quality_report.pdf", type: "PDF", step: 4 },
      ],
    },
  },
  {
    id: "JOB-3988",
    title: "Coolant Loop Baseline",
    status: "finished",
    meta: "COOLANT-CFD-D-T · CFD Solver v4.0",
    segments: [{ state: "done" }, { state: "done" }, { state: "done" }],
    time: "41m 02s",
    startedAt: now - 12 * DAY,
    detail: {
      source: { kind: "workflow", name: "COOLANT-CFD-D-T v1.3.2" },
      startedBy: VANCE,
      started: "Nov 22, 14:05",
      stages: [
        {
          steps: [
            {
              name: "Case setup",
              state: "done",
              agent: "CFD Solver v4.0 · setup_case",
              status: "Baseline inlet 5.2 m/s",
              elapsed: "3m 40s",
            },
            {
              name: "Solve",
              state: "done",
              agent: "CFD Solver v4.0 · solve",
              status: "Converged · artifact baseline_flow.vtk",
              elapsed: "33m 18s",
            },
            {
              name: "Report",
              state: "done",
              agent: "Synthesis Agent · write_report",
              status: "artifact baseline_report.pdf",
              elapsed: "4m 04s",
            },
          ],
        },
      ],
      artifacts: [
        { name: "baseline_flow.vtk", type: "VTK", step: 2 },
        { name: "baseline_report.pdf", type: "PDF", step: 3 },
      ],
    },
  },
  {
    id: "JOB-3874",
    title: "Reactor Assembly QA",
    status: "finished",
    meta: "MESH-REFINE · Mesh Generator v1.6",
    segments: [{ state: "done" }, { state: "done" }],
    time: "1h 05m",
    startedAt: now - 45 * DAY,
    detail: {
      source: { kind: "workflow", name: "MESH-REFINE v1.9.0" },
      startedBy: "M. Ortiz",
      started: "Oct 20, 08:30",
      stages: [
        {
          steps: [
            {
              name: "Mesh generation",
              state: "done",
              agent: "Mesh Generator v1.6",
              status: "artifact assembly_mesh.vtk",
              elapsed: "52m 11s",
            },
            {
              name: "QA report",
              state: "done",
              agent: "Report Writer v0.7",
              status: "artifact assembly_qa.pdf",
              elapsed: "12m 49s",
            },
          ],
        },
      ],
      artifacts: [
        { name: "assembly_mesh.vtk", type: "VTK", step: 1 },
        { name: "assembly_qa.pdf", type: "PDF", step: 2 },
      ],
    },
  },
];
