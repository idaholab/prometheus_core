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

/* The viewer frame's bar icon by kind (Figma K.1, K.3). The icon is
 * decorative, so the test reads lucide's class name for it. */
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
  };
}

test.each([
  ["ifc", "plant.ifc", "lucide-box"],
  ["json", "sizing.json", "lucide-file-braces"],
  ["pdf", "report.pdf", "lucide-file-text"],
  ["image", "photo.png", "lucide-file"],
] as const)("a %s artifact (%s) gets the %s icon in the viewer bar", (hint, name, icon) => {
  render(<ArtifactViewerFrame artifact={artifact(hint, name)} />);

  const bar = screen.getByRole("heading", { level: 3 }).parentElement!;
  expect(bar.querySelector("svg")!.classList).toContain(icon);
});
