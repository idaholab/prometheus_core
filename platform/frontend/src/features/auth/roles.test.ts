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
import { isPlatformAdmin } from "./roles.ts";

// Behavior: only the backend's "admin" role runs the deployment; any other
// role, or nobody signed in, doesn't.
test("only an admin is a platform admin", () => {
  expect(isPlatformAdmin({ identifier: "a", role: "admin", provider: "local" })).toBe(true);
  expect(isPlatformAdmin({ identifier: "a", role: "user", provider: "local" })).toBe(false);
  expect(isPlatformAdmin(null)).toBe(false);
});
