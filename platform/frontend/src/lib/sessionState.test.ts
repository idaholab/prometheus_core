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

/* The session-state registry: everything registered is reset together. */
import { expect, test, vi } from "vitest";
import { registerSessionReset, resetSessionState } from "./sessionState.ts";

// Behavior: a reset runs every registered reset, each once, however often it was registered.
test("resetSessionState runs every registered reset once", () => {
  const a = vi.fn();
  const b = vi.fn();
  registerSessionReset(a);
  registerSessionReset(b);
  registerSessionReset(a);

  resetSessionState();
  expect(a).toHaveBeenCalledOnce();
  expect(b).toHaveBeenCalledOnce();
});
