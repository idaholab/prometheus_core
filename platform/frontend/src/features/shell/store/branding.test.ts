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

/* The branding store's pure helpers: which logo to show and the tab title.
 * BrandHeader.dom.test.tsx covers what the sidebar and tab show. */
import assert from "node:assert/strict";
import { test } from "vitest";
import { documentTitleFor, logoCandidates, PLACEHOLDER_BRANDING } from "./branding.ts";

const branding = (patch: Partial<typeof PLACEHOLDER_BRANDING>) => ({ ...PLACEHOLDER_BRANDING, ...patch });

test("the project logo comes first, then the org logo", () => {
  assert.deepEqual(logoCandidates(branding({ projectLogoUrl: "/p.svg", orgLogoUrl: "/o.svg" })), [
    "/p.svg",
    "/o.svg",
  ]);
});

test("a missing or empty logo is skipped, and no logos means the default mark", () => {
  assert.deepEqual(logoCandidates(branding({ projectLogoUrl: "", orgLogoUrl: "/o.svg" })), ["/o.svg"]);
  assert.deepEqual(logoCandidates(branding({ projectLogoUrl: null, orgLogoUrl: null })), []);
});

test("the tab title is the short name, or the project name when there's no short name", () => {
  assert.equal(documentTitleFor(branding({ projectShortName: "RD" })), "RD");
  assert.equal(documentTitleFor(branding({ projectShortName: "  " })), "Reactor Design");
});
