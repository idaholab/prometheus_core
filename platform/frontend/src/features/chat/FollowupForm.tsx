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
 * Renders a `needs_info` turn's `FormField[]` and submits `followup_answers`
 * (keyed by `FormField.id`) via the next `POST /api/chat/messages`.
 *
 * Replaces the Chainlit `askUserState`-driven DynamicForm: the form is just data now.
 */

import { useState } from "react";
import type { FormField } from "@/lib/api/types";
import { Button } from "@/components/ui/Button";
import { FormFieldControl } from "./FormFieldControl";
import { initialValues } from "./formValues";

export function FollowupForm({
  fields,
  disabled,
  onSubmit,
}: {
  fields: FormField[];
  disabled?: boolean;
  onSubmit: (answers: Record<string, unknown>) => void;
}) {
  const [values, setValues] = useState<Record<string, unknown>>(() => initialValues(fields));

  const setValue = (id: string, v: unknown) => setValues((prev) => ({ ...prev, [id]: v }));

  const missingRequired = fields.some(
    (f) => f.required && (values[f.id] === "" || values[f.id] === undefined || values[f.id] === null),
  );

  return (
    <form
      className="mt-2 space-y-3 rounded-xl border border-base-300 bg-base-200 p-4 max-w-xl"
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled && !missingRequired) onSubmit(values);
      }}
    >
      {fields.map((f) => (
        <div key={f.id} className="space-y-1">
          <label htmlFor={f.id} className="flex items-center gap-2 text-sm font-medium">
            {f.label}
            {f.required && <span className="text-error">*</span>}
          </label>
          <FormFieldControl
            field={f}
            value={values[f.id]}
            disabled={disabled}
            onChange={(v) => setValue(f.id, v)}
          />
          {f.help && <p className="text-xs text-content-subtle">{f.help}</p>}
        </div>
      ))}
      <Button
        variant="primary"
        size="sm"
        type="submit"
        label="Submit"
        disabled={disabled || missingRequired}
      />
    </form>
  );
}
