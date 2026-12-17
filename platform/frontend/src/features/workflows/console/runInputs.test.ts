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
import type { WorkflowInputField } from "@/lib/api/types";
import { inputError, inputErrors, toWorkflowInputs } from "./runInputs";

function field(over: Partial<WorkflowInputField>): WorkflowInputField {
  return {
    id: "x",
    label: "Value",
    input_type: "text",
    required: true,
    unit: null,
    example: null,
    ...over,
  };
}

test("a required field turns away an empty or blank value; an optional one doesn't", () => {
  expect(inputError(field({ label: "Material ID" }), "")).toBe("Enter Material ID.");
  expect(inputError(field({ label: "Material ID" }), "   ")).toBe("Enter Material ID.");
  expect(inputError(field({ input_type: "select" }), "")).toBe("Choose an option.");
  expect(inputError(field({ required: false }), "")).toBeUndefined();
  expect(inputError(field({ required: false, input_type: "number", min: 0 }), "")).toBeUndefined();
});

test("a number is checked against its range, with the unit, and its step", () => {
  const temperature = field({ input_type: "number", min: 0, max: 400, unit: "C" });
  expect(inputError(temperature, 300)).toBeUndefined();
  expect(inputError(temperature, 500)).toBe("Enter a value from 0 C to 400 C.");
  expect(inputError(field({ input_type: "number", min: 1 }), 0)).toBe("Enter at least 1.");
  expect(inputError(field({ input_type: "number", max: 10, unit: "MPa" }), 11)).toBe("Enter at most 10 MPa.");
  expect(inputError(field({ input_type: "number", step: 1 }), 2.5)).toBe("Enter a whole number.");
  expect(inputError(field({ input_type: "number", step: 0.1 }), 0.3)).toBeUndefined();
  expect(inputError(field({ input_type: "number", step: 0.5, unit: "h" }), 0.2)).toBe(
    "Enter a value in steps of 0.5 h.",
  );
  expect(inputError(field({ input_type: "number" }), "abc")).toBe("Enter a number.");
});

test("a step counts from the minimum, and a select with no options takes nothing", () => {
  const halves = field({ input_type: "number", min: 0.5, step: 1 });
  expect(inputError(halves, 2.5)).toBeUndefined();
  expect(inputError(halves, 2)).toBe("Enter a whole number.");
  expect(inputError(field({ input_type: "select", options: null }), "a")).toBe("Choose one of the options.");
});

test("a select takes only its options, and an email needs an address", () => {
  const options = [
    { label: "Steel", value: "steel" },
    { label: "Zircaloy", value: "zr" },
  ];
  expect(inputError(field({ input_type: "select", options }), "zr")).toBeUndefined();
  expect(inputError(field({ input_type: "select", options }), "lead")).toBe("Choose one of the options.");
  expect(inputError(field({ input_type: "email" }), "a@b.co")).toBeUndefined();
  expect(inputError(field({ input_type: "email" }), "nope")).toBe("Enter an email address.");
});

test("inputErrors lists only the fields that fail, and toWorkflowInputs sends only the values given", () => {
  const fields = [
    field({ id: "material_id" }),
    field({ id: "temperature", input_type: "number", max: 400 }),
    field({ id: "pressure", input_type: "number", required: false }),
  ];
  expect(inputErrors(fields, { material_id: " SS316 ", temperature: 900, pressure: "" })).toEqual({
    temperature: "Enter at most 400.",
  });
  expect(toWorkflowInputs(fields, { material_id: " SS316 ", temperature: 300, pressure: "" })).toEqual({
    material_id: "SS316",
    temperature: 300,
  });
});
