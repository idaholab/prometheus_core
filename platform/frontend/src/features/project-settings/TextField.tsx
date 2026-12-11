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
  label: string;
  /** What the field starts with. Editing it isn't wired up yet (PPLT-620). */
  defaultValue: string;
  /** One line under the input, read out with it. */
  hint?: string;
}

/**
 * A labeled text input with an optional hint, in the app's DaisyUI input
 * style. Stands in for the shared Field (PPLT-578) and TextInput (PPLT-580)
 * until they land, then this file goes.
 */
export function TextField({ label, defaultValue, hint }: TextFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs leading-4 font-medium text-base-content">
        {label}
      </label>
      <input
        id={id}
        type="text"
        defaultValue={defaultValue}
        aria-describedby={hint ? hintId : undefined}
        className="input h-9 w-full text-[13px]"
      />
      {hint && (
        <p id={hintId} className="m-0 text-xs leading-4 text-content-subtle">
          {hint}
        </p>
      )}
    </div>
  );
}
