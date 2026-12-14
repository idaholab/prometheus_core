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

/* ArtifactViewerBody: an artifact goes to the viewer its kind maps to, and the
 * caller's layout classes reach the wrapper. How it fills a panel is in the
 * status panel and Artifacts page screenshots. */
import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { ArtifactMeta } from "@/lib/api/types";
import { ArtifactViewerBody } from "./ArtifactViewerBody";

vi.mock("./ElementRenderer", () => ({
  ElementList: ({ elements }: { elements: { name: string; type?: string; url?: string }[] }) => (
    <ul>
      {elements.map((e) => (
        <li key={e.name}>{`${e.type ?? ""} ${e.name} ${e.url ?? ""}`}</li>
      ))}
    </ul>
  ),
}));

const PDF: ArtifactMeta = {
  artifact_id: "ART-1",
  name: "report.pdf",
  description: "A report",
  tags: [],
  render_hint: "pdf",
  content_url: "/files/report.pdf",
};

test("renders the artifact as its viewer element, inside the caller's classes", () => {
  const { container } = render(<ArtifactViewerBody artifact={PDF} className="h-95" />);

  expect(screen.getByRole("listitem")).toHaveTextContent("pdf report.pdf /files/report.pdf");
  expect(container.firstElementChild).toHaveClass("flex", "h-95");
});
