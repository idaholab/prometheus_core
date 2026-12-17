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

import { expect, test } from "vitest";
import type { Workflow, WorkflowInputField } from "@/lib/api/types";
import { OTHER, SEED, SEED_DETAIL } from "@/test/workflowFixtures";
import {
  inputHint,
  recentWorkflows,
  versionLabel,
  workflowCommandName,
  workflowForCommand,
} from "./composerWorkflow";

test("a workflow's command name is its id as the client-agent slugs it, and finds it again", () => {
  expect(workflowCommandName("comprehensive_material_analysis")).toBe("comprehensive_material_analysis");
  expect(workflowCommandName("Heat-Survey v2")).toBe("heat_survey_v2");
  expect(workflowForCommand("Comprehensive_Material_Analysis", [OTHER, SEED])).toBe(SEED);
  expect(workflowForCommand("help", [OTHER, SEED])).toBeUndefined();
});

const named = (id: string): Workflow => ({ ...SEED, workflow_id: id, name: id });

test("the menu lists the workflows used last first, then the rest by the list's order", () => {
  const list = ["a", "b", "c", "d"].map(named);
  expect(recentWorkflows(list, []).map((w) => w.workflow_id)).toEqual(["a", "b", "c"]);
  expect(recentWorkflows(list, ["d", "gone", "b"]).map((w) => w.workflow_id)).toEqual(["d", "b", "a"]);
  expect(recentWorkflows([OTHER], ["x"])).toEqual([OTHER]);
});

test("a version reads with a v, once", () => {
  expect(versionLabel("1.2.0")).toBe("v1.2.0");
  expect(versionLabel("v2.1")).toBe("v2.1");
});

test("the hint names the required inputs with their units, then their examples", () => {
  expect(inputHint(SEED_DETAIL.inputs.required)).toBe(
    "Material ID and coolant temperature (°C), e.g. SS316, 300",
  );
  expect(inputHint([])).toBeNull();
});

test("the hint keeps an acronym's case, lists three inputs with commas, and leaves out missing examples", () => {
  const field = (label: string, over: Partial<WorkflowInputField> = {}): WorkflowInputField => ({
    id: label,
    label,
    input_type: "text",
    required: true,
    unit: null,
    example: null,
    ...over,
  });
  expect(
    inputHint([field("Mesh file"), field("ID of run"), field("Pressure", { unit: "MPa", example: 15 })]),
  ).toBe("Mesh file, ID of run and pressure (MPa), e.g. 15");
  expect(inputHint([field("Mesh file")])).toBe("Mesh file");
});
