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
      // Figma J.6
      pause: {
        reason:
          "Mesh Quality Checker v0.6 raised checkpoint CKP-8841 because aspect ratio (3.2) is above the 3.0 threshold. The job picks up where it left off once someone approves it.",
        checkpoint: "CKP-8841",
        assignedTo: "Reviewers · MARVEL",
      },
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
      duration: "14m 51s",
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
              status: "Solver diverged at load step 14 of 20",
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
      // Figma J.7
      error: {
        reportedBy: "FEA Solver v2.2",
        message:
          "Solver diverged at load step 14/20: element 88,412 inverted (Jacobian < 0). Check mesh quality near the weld toe.",
      },
      // Figma J.3
      artifacts: [
        {
          name: "nozzle_geometry_check.json",
          type: "JSON",
          step: 1,
          outcome: { label: "complete" },
          madeFrom: [
            { kind: "step", label: "Step 1 · Geometry Validator v1.1" },
            { kind: "file", name: "RPV_nozzle.step" },
            { kind: "hash", value: "9b2e…7d40" },
            { kind: "upload", by: "M. Ortiz" },
          ],
        },
        {
          name: "load_case_partial.log",
          type: "LOG",
          step: 2,
          outcome: { label: "partial (failed)", failed: true },
          madeFrom: [
            { kind: "step", label: "Step 2 · FEA Solver v2.2", failed: true },
            { kind: "file", name: "nozzle_geometry_check.json" },
            { kind: "file", name: "weld_mesh.vtk", fromJob: "JOB-4019" },
          ],
        },
      ],
      record: {
        inputs: [
          { name: "geometry", value: "RPV_nozzle.step", file: { hash: "9b2e…7d40" } },
          { name: "weld_mesh", value: "weld_mesh.vtk", file: { hash: "c4a1…0e93", fromJob: "JOB-4019" } },
          { name: "load_cases", value: "20" },
          { name: "material", value: "SA-508 Gr.3" },
        ],
        versions: [
          { label: "step 1", value: "Geometry Validator v1.1", image: "a91c…04e2" },
          { label: "step 2", value: "FEA Solver v2.2", image: "3be0…77a5" },
          { label: "step 3", value: "Synthesis Agent v1.4", image: "e4b8…11c7" },
        ],
        events: [
          {
            time: "09:02:11",
            actor: { kind: "person", name: "M. Ortiz" },
            action: "started the job from workflow STRESS-QUAL-WELD",
          },
          {
            time: "09:04:21",
            actor: { kind: "agent", name: "Geometry Validator v1.1" },
            action: "produced nozzle_geometry_check.json",
          },
          {
            time: "09:16:53",
            actor: { kind: "agent", name: "FEA Solver v2.2" },
            action: "failed at load step 14 of 20 · job failed",
          },
        ],
        usedBy: [],
      },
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
        {
          name: "geometry_report.json",
          type: "JSON",
          step: 1,
          outcome: { label: "complete" },
          madeFrom: [
            { kind: "step", label: "Step 1 · Geometry Validator v1.1" },
            { kind: "file", name: "RC-7_assembly.step", fromJob: "JOB-3874" },
          ],
        },
        {
          name: "mesh_rc7_assembly.vtk",
          type: "VTK",
          step: 2,
          outcome: { label: "complete" },
          madeFrom: [
            { kind: "step", label: "Step 2 · Mesh Generator v1.8" },
            { kind: "file", name: "geometry_report.json" },
          ],
        },
        {
          name: "mesh_quality_report.pdf",
          type: "PDF",
          step: 4,
          outcome: { label: "complete" },
          madeFrom: [
            { kind: "step", label: "Step 4 · Report Writer v0.9" },
            { kind: "file", name: "mesh_rc7_assembly.vtk" },
          ],
        },
      ],
      // Figma J.2
      record: {
        inputs: [
          { name: "target_y_plus", value: "1.0" },
          { name: "max_cells", value: "50,000" },
          { name: "boundary_layers", value: "5" },
          { name: "geometry", value: "RC-7_assembly.step", file: { hash: "3f9a…c21e", fromJob: "JOB-3874" } },
        ],
        versions: [
          { label: "step 1", value: "Geometry Validator v1.1", image: "a91c…04e2" },
          { label: "step 2", value: "Mesh Generator v1.8", image: "7d30…b19f" },
          { label: "step 3", value: "Mesh Quality Checker v0.6", image: "52ee…9a01" },
          { label: "step 4", value: "Report Writer v0.9", image: "e4b8…11c7" },
        ],
        events: [
          {
            time: "10:42:05",
            actor: { kind: "person", name: VANCE },
            action: "started the job from chat “Thermal Analysis RC-7”",
          },
          {
            time: "10:43:17",
            actor: { kind: "agent", name: "Geometry Validator v1.1" },
            action: "produced geometry_report.json",
          },
          {
            time: "10:50:02",
            actor: { kind: "agent", name: "Mesh Generator v1.8" },
            action: "produced mesh_rc7_assembly.vtk",
          },
          {
            time: "10:51:40",
            actor: { kind: "agent", name: "Mesh Quality Checker v0.6" },
            action: "raised checkpoint CKP-8841 for review",
          },
          {
            time: "11:09:47",
            actor: { kind: "person", name: "M. Ortiz" },
            action: "approved CKP-8841 · “Aspect ratio OK for this case”",
          },
          {
            time: "11:14:15",
            actor: { kind: "agent", name: "Report Writer v0.9" },
            action: "produced mesh_quality_report.pdf · job finished",
          },
        ],
        usedBy: ["JOB-4029"],
      },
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
      record: {
        inputs: [
          { name: "inlet_velocity", value: "5.2 m/s" },
          { name: "turbulence_model", value: "k-ω SST" },
        ],
        versions: [
          { label: "step 1", value: "CFD Solver v4.0", image: "0d7c…5b12" },
          { label: "step 2", value: "CFD Solver v4.0", image: "0d7c…5b12" },
          { label: "step 3", value: "Synthesis Agent v1.3", image: "8f21…c009" },
        ],
        events: [
          {
            time: "14:05:00",
            actor: { kind: "person", name: VANCE },
            action: "started the job from workflow COOLANT-CFD-D-T",
          },
          {
            time: "14:42:01",
            actor: { kind: "agent", name: "CFD Solver v4.0" },
            action: "produced baseline_flow.vtk",
          },
          {
            time: "14:46:05",
            actor: { kind: "agent", name: "Synthesis Agent v1.3" },
            action: "produced baseline_report.pdf · job finished",
          },
        ],
        usedBy: ["JOB-4030"],
      },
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
      record: {
        inputs: [{ name: "geometry", value: "RC-7_assembly.step", file: { hash: "3f9a…c21e" } }],
        versions: [
          { label: "step 1", value: "Mesh Generator v1.6", image: "11aa…4c3e" },
          { label: "step 2", value: "Report Writer v0.7", image: "9e0d…2f88" },
        ],
        events: [
          {
            time: "08:30:12",
            actor: { kind: "person", name: "M. Ortiz" },
            action: "started the job from workflow MESH-REFINE",
          },
          {
            time: "09:22:23",
            actor: { kind: "agent", name: "Mesh Generator v1.6" },
            action: "produced assembly_mesh.vtk",
          },
          {
            time: "09:35:12",
            actor: { kind: "agent", name: "Report Writer v0.7" },
            action: "produced assembly_qa.pdf · job finished",
          },
        ],
        usedBy: ["JOB-4028"],
      },
    },
  },
];
