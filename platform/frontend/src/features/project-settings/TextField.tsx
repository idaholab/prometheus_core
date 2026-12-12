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

import { useId } from "react";

interface TextFieldProps {
  /** The input's id. One is made up when left out. */
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** One line under the input, read out with it. */
  hint?: string;
  /** What's wrong with the value. Shown under the input in the error color and read out with it. */
  error?: string;
}

/**
 * A labeled text input with an optional hint and error, in the app's DaisyUI
 * input style. Stands in for the shared Field (PPLT-578) and TextInput
 * (PPLT-580) until they land, then this file goes.
 */
export function TextField({ id: givenId, label, value, onChange, hint, error }: TextFieldProps) {
  const madeId = useId();
  const id = givenId ?? madeId;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [error && errorId, hint && hintId].filter(Boolean).join(" ");
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs leading-4 font-medium text-base-content">
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={`input h-9 w-full text-[13px] ${error ? "input-error" : ""}`}
      />
      {error && (
        <p id={errorId} className="m-0 text-xs leading-4 text-error-text">
          {error}
        </p>
      )}
      {hint && (
        <p id={hintId} className="m-0 text-xs leading-4 text-content-subtle">
          {hint}
        </p>
      )}
    </div>
  );
}
