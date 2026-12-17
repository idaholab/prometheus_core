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
 * The input for one `FormField`, by its `input_type`: what the chat follow-up
 * form and the Workflow Console's run form both draw. The label, help and
 * error around it are the form's. Stands in for the shared Field (PPLT-578)
 * and its inputs until they land.
 */

import type { FormField } from "@/lib/api/types";

const TEXT_TYPES: Partial<Record<FormField["input_type"], string>> = {
  password: "password",
  email: "email",
  date: "date",
  datetime: "datetime-local",
};

/**
 * A number field's value is a number, or "" while it's empty; a checkbox's a
 * boolean; any other a string. `id` is the element's, `field.id` when left
 * out; `invalid` and `describedBy` come from a form that shows errors.
 */
export function FormFieldControl({
  field: f,
  id = f.id,
  value,
  disabled,
  invalid,
  describedBy,
  onChange,
}: {
  field: FormField;
  id?: string;
  value: unknown;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  onChange: (value: unknown) => void;
}) {
  const aria = {
    "aria-required": f.required || undefined,
    "aria-invalid": invalid || undefined,
    "aria-describedby": describedBy || undefined,
  };
  const text = String(value ?? "");
  const inputClass = `input input-bordered input-sm w-full ${invalid ? "input-error" : ""}`.trim();
  switch (f.input_type) {
    case "textarea":
      return (
        <textarea
          id={id}
          {...aria}
          disabled={disabled}
          rows={f.rows ?? 3}
          placeholder={f.placeholder ?? ""}
          className={`textarea textarea-bordered textarea-sm w-full ${invalid ? "textarea-error" : ""}`.trim()}
          value={text}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case "select":
      return (
        <select
          id={id}
          {...aria}
          disabled={disabled}
          className={`select select-bordered select-sm w-full ${invalid ? "select-error" : ""}`.trim()}
          value={text}
          onChange={(e) => onChange(e.target.value)}
        >
          {(f.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case "checkbox":
      return (
        <input
          id={id}
          {...aria}
          type="checkbox"
          disabled={disabled}
          className="checkbox checkbox-sm"
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked)}
        />
      );
    case "number":
      return (
        <input
          id={id}
          {...aria}
          type="number"
          disabled={disabled}
          className={inputClass}
          value={text}
          placeholder={f.placeholder ?? ""}
          min={f.min ?? undefined}
          max={f.max ?? undefined}
          step={f.step ?? undefined}
          onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
        />
      );
    default:
      return (
        <input
          id={id}
          {...aria}
          type={TEXT_TYPES[f.input_type] ?? "text"}
          disabled={disabled}
          className={inputClass}
          value={text}
          placeholder={f.placeholder ?? ""}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }
}
