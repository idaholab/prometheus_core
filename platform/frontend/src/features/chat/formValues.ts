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

import type { FormField } from "@/lib/api/types";

/** Each field's starting value: its default, else unchecked, the first option, or empty. */
export function initialValues(fields: FormField[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.default !== undefined && f.default !== null) {
      out[f.id] = f.default;
    } else if (f.input_type === "checkbox") {
      out[f.id] = false;
    } else if (f.input_type === "select") {
      out[f.id] = f.options?.[0]?.value ?? "";
    } else {
      out[f.id] = "";
    }
  }
  return out;
}
