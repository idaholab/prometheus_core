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

/* The viewer frame's bar by kind (Figma K.1, K.3): it names the viewer each
 * kind opens in. Its icon is decorative (aria-hidden), so the bar's text is
 * what's checked. */
import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { ArtifactViewerFrame } from "./ArtifactViewerFrame";
import type { LibraryArtifact } from "./types";

vi.mock("@/features/artifacts/ArtifactViewerBody", () => ({
  ArtifactViewerBody: () => <p>Viewer</p>,
}));

function artifact(render_hint: LibraryArtifact["render_hint"], name: string): LibraryArtifact {
  return {
    artifact_id: "ART-1",
    name,
    content_url: `/files/${name}`,
    description: "",
    tags: [],
    render_hint,
    size_bytes: 1024,
    origin: { kind: "upload", by: "M. Ortiz" },
    started_by: "M. Ortiz",
    created_at: "2026-12-04T12:00:00Z",
    details: { format: "", checksum: "", scope: "", stored_in: "" },
    lineage: { made_from: [], used_by: [], produced: [] },
    review: { status: "uploaded" },
  };
}

test.each([
  ["ifc", "plant.ifc", "IFC viewer"],
  ["mesh", "part.stl", "Mesh viewer"],
  ["json", "sizing.json", "JSON viewer"],
  ["pdf", "report.pdf", "PDF viewer"],
  ["image", "photo.png", "Image viewer"],
  ["thermal", "run.json", "Thermal viewer"],
  ["reference", "paper.pdf", "Reference viewer"],
  ["html", "summary.html", "HTML viewer"],
] as const)("a %s artifact (%s) is shown in the %s", (hint, name, viewer) => {
  render(<ArtifactViewerFrame artifact={{ ...artifact(hint, name), mesh_url: "/mesh/part" }} />);

  expect(screen.getByRole("heading", { level: 3, name: viewer })).toBeInTheDocument();
});
