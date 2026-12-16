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

/* The Provenance tab with the app's CSS: what jsdom can't show, such as
 * whether the lineage rows read out beside the tree come into view when
 * they take focus. */
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { ArtifactTabs } from "./ArtifactTabs";
import { DEFAULT_PROVENANCE_VIEW } from "./provenance/familyTree";
import type { LibraryArtifact } from "./types";

const NOW = Date.parse("2026-11-30T10:40:00Z");

const SIZING: LibraryArtifact = {
  artifact_id: "ART-1",
  name: "sizing.json",
  mime_type: "application/json",
  description: "System sizing",
  tags: [],
  render_hint: "json",
  content_url: "/files/sizing.json",
  size_bytes: 14 * 1024,
  origin: { kind: "upload", by: "M. Ortiz" },
  started_by: "M. Ortiz",
  created_at: "2026-11-30T08:40:00Z",
  details: { format: "JSON", checksum: "sha256 0", scope: "Project", stored_in: "DeepLynx" },
  lineage: { made_from: [], used_by: [], produced: [] },
  review: { status: "uploaded" },
};
const PLANT: LibraryArtifact = {
  ...SIZING,
  artifact_id: "ART-2",
  name: "plant_rc7.ifc",
  description: "3D facility model",
  origin: { kind: "job", jobId: "JOB-4033", agent: "BIM & Layout Agent" },
  started_by: "Dr. A. Vance",
  lineage: {
    made_from: [{ artifact_id: "ART-1", name: "sizing.json" }],
    used_by: [{ jobId: "JOB-4034", label: "Structural Analysis" }],
    produced: [],
  },
  review: { status: "approved", checkpoint: "CKP-1", by: "M. Ortiz", at: "2026-11-30T09:14:00Z" },
};

// Behavior: the lineage rows are read out beside the tree but not drawn;
// when focus reaches one of their controls they come into view, so a
// sighted keyboard user sees where focus is, and they hide again after.
test("the lineage rows come into view while focus is in them", async () => {
  render(
    <MemoryRouter>
      <div style={{ width: 900 }}>
        <ArtifactTabs
          artifact={PLANT}
          library={[SIZING, PLANT]}
          tab="provenance"
          onTabChange={() => {}}
          provenanceView={DEFAULT_PROVENANCE_VIEW}
          onProvenanceViewChange={() => {}}
          now={NOW}
          onOpen={() => {}}
          knownIds={new Set(["ART-1", "ART-2"])}
          jobsPath="/jobs-console"
          approvalQueuePath="/approval-queue"
        />
      </div>
    </MemoryRouter>,
  );
  const lineage = screen.getByRole("button", { name: "sizing.json" });
  // Shown when the page at the button's center is the button: hidden, it's clipped away.
  const shown = () => {
    lineage.scrollIntoView({ block: "center" });
    const { left, top, width, height } = lineage.getBoundingClientRect();
    return lineage.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  };
  expect(shown()).toBe(false);

  // The zoom buttons are the tree's last controls; the lineage rows follow them.
  await userEvent.click(screen.getByRole("button", { name: "Fit to view" }));
  await userEvent.tab();
  expect(lineage).toHaveFocus();
  await waitFor(() => expect(shown()).toBe(true));

  await userEvent.tab({ shift: true });
  expect(shown()).toBe(false);
});
