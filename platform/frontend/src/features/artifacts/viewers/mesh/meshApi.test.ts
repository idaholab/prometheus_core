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

import assert from "node:assert/strict";
import { test } from "vitest";

import { meshFailureMessage } from "./meshApi.ts";

const GENERIC = "The mesh couldn't be prepared. Try again, or download the file.";

test("a conversion failure shows the backend's reason", () => {
  assert.equal(
    meshFailureMessage({ status: 422, message: "Could not convert out.e for viewing." }),
    "Could not convert out.e for viewing.",
  );
});

test("other errors become plain words", () => {
  for (const err of [
    { status: 500, message: "Request failed (500)" },
    { status: 502, message: "" },
    { status: 422, message: "" },
    { status: "network", message: "The server is unreachable" },
    undefined,
  ]) {
    assert.equal(meshFailureMessage(err), GENERIC, JSON.stringify(err));
  }
});

test("a timeout says so", () => {
  assert.equal(
    meshFailureMessage({ status: "timeout", message: "The server took too long to answer" }),
    "Preparing the mesh took too long. Try again, or download the file.",
  );
});
