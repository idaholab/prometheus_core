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

/* FormFieldControl in each input type, as the chat follow-up form and the Workflow
 * Console's run form draw it, each with the label a form puts beside it. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import type { FormField } from "@/lib/api/types";
import { FormFieldControl } from "./FormFieldControl";
import { initialValues } from "./formValues";

/** The control with its label, holding its own value. */
function Labeled({ field, invalid }: { field: FormField; invalid?: boolean }) {
  const [value, setValue] = useState(() => initialValues([field])[field.id]);
  const errorId = `${field.id}-error`;
  return (
    <div className="flex w-80 flex-col gap-1.5">
      <label htmlFor={field.id} className="text-xs font-medium text-base-content">
        {field.label}
      </label>
      <FormFieldControl
        field={field}
        value={value}
        invalid={invalid}
        describedBy={invalid ? errorId : undefined}
        onChange={setValue}
      />
      {invalid && (
        <p id={errorId} className="m-0 text-xs text-error-ink">
          Enter at most 400 C.
        </p>
      )}
    </div>
  );
}

const base = { required: false } as const;
const FIELDS: Record<string, FormField> = {
  text: { ...base, id: "material", label: "Material ID", input_type: "text", placeholder: "e.g. SS316" },
  number: {
    ...base,
    id: "temperature",
    label: "Coolant temperature (C)",
    input_type: "number",
    min: 0,
    max: 400,
  },
  select: {
    ...base,
    id: "grade",
    label: "Grade",
    input_type: "select",
    options: [
      { label: "SS316", value: "ss316" },
      { label: "SS304", value: "ss304" },
    ],
  },
  checkbox: { ...base, id: "irradiated", label: "Irradiated", input_type: "checkbox" },
  textarea: { ...base, id: "notes", label: "Notes", input_type: "textarea", rows: 3 },
  date: { ...base, id: "day", label: "Start date", input_type: "date" },
};

const meta = {
  title: "UI/FormFieldControl",
  component: Labeled,
  // A shared component: an accessibility problem fails the build, not a warning
  parameters: { a11y: { test: "error" } },
  args: { field: FIELDS.text },
} satisfies Meta<typeof Labeled>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Text: Story = {};
export const NumberField: Story = { name: "Number", args: { field: FIELDS.number } };
export const Select: Story = { args: { field: FIELDS.select } };
export const Checkbox: Story = { args: { field: FIELDS.checkbox } };
export const Textarea: Story = { args: { field: FIELDS.textarea } };
export const DateField: Story = { name: "Date", args: { field: FIELDS.date } };
/** A value its form turned away: marked invalid and described by the error under it. */
export const Invalid: Story = { args: { field: FIELDS.number, invalid: true } };
