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

/**
 * The run form's checks: what the workflow API says about each input
 * (required, type, number range and step, allowed options, unit). Values are
 * as FormFieldControl gives them. Stands in for PPLT-633's shared rules until
 * they land, then this file goes.
 */

import type { WorkflowInputField } from "@/lib/api/types";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Whether a value counts as not given: empty, blank text, or nothing. */
export function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}

/** A number with the field's unit, as "400 C". */
function withUnit(n: number, unit: string | null): string {
  return unit ? `${n} ${unit}` : String(n);
}

/** What's wrong with `value` for `field`, or undefined when it passes. An empty optional field passes. */
export function inputError(field: WorkflowInputField, value: unknown): string | undefined {
  if (isEmpty(value)) {
    if (!field.required) return undefined;
    return field.input_type === "select" ? "Choose an option." : `Enter ${field.label}.`;
  }
  switch (field.input_type) {
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return "Enter a number.";
      const { min, max, step, unit } = field;
      const hasMin = min !== null && min !== undefined;
      const hasMax = max !== null && max !== undefined;
      if ((hasMin && value < min) || (hasMax && value > max)) {
        if (hasMin && hasMax) return `Enter a value from ${withUnit(min, unit)} to ${withUnit(max, unit)}.`;
        return hasMin ? `Enter at least ${withUnit(min, unit)}.` : `Enter at most ${withUnit(max!, unit)}.`;
      }
      if (step) {
        // Rounded, so 0.3 in steps of 0.1 isn't turned away by floating point.
        const steps = (value - (hasMin ? min : 0)) / step;
        if (Math.abs(steps - Math.round(steps)) > 1e-9) {
          return step === 1 ? "Enter a whole number." : `Enter a value in steps of ${withUnit(step, unit)}.`;
        }
      }
      return undefined;
    }
    case "select":
      return (field.options ?? []).some((o) => o.value === value) ? undefined : "Choose one of the options.";
    case "email":
      return EMAIL.test(String(value).trim()) ? undefined : "Enter an email address.";
    default:
      return undefined;
  }
}

/** Each field's error, by its id; only the fields that have one. */
export function inputErrors(
  fields: WorkflowInputField[],
  values: Record<string, unknown>,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const error = inputError(f, values[f.id]);
    if (error) errors[f.id] = error;
  }
  return errors;
}

/** The body's `workflow_inputs`: every given value by its field's id, text trimmed. */
export function toWorkflowInputs(
  fields: WorkflowInputField[],
  values: Record<string, unknown>,
): Record<string, unknown> {
  const inputs: Record<string, unknown> = {};
  for (const f of fields) {
    const value = values[f.id];
    if (isEmpty(value)) continue;
    inputs[f.id] = typeof value === "string" ? value.trim() : value;
  }
  return inputs;
}
