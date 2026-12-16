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

/* PageArtifacts: the page's own wiring (the placeholder artifacts, newest
 * first, the first one open, the open tab). LayoutArtifacts.dom.test.tsx
 * covers the list's behavior. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test, vi } from "vitest";
import type { ArtifactMeta } from "@/lib/api/types";
import { PageArtifacts } from "./PageArtifacts.tsx";

vi.mock("@/features/artifacts/ArtifactViewerBody", () => ({
  ArtifactViewerBody: ({ artifact }: { artifact: ArtifactMeta }) => <p>Viewing {artifact.name}</p>,
}));

function renderPage(element = <PageArtifacts />) {
  render(<RouterProvider router={createMemoryRouter([{ path: "/", element }])} />);
}

test("lists the placeholder artifacts newest first and opens the first", () => {
  renderPage();

  const cards = within(screen.getByRole("region", { name: "Artifacts" })).getAllByRole("button");
  expect(cards).toHaveLength(8);
  expect(cards[0]).toHaveAccessibleName(/modal_results\.json/);
  expect(cards[0]).toHaveAttribute("aria-current", "true");
  expect(cards[0]).toHaveTextContent("40m ago");
  expect(cards.at(-1)).toHaveAccessibleName(/geometry_report\.json/);
  expect(
    within(screen.getByRole("region", { name: "Artifact details" })).getByRole("heading", {
      name: "modal_results.json",
    }),
  ).toBeInTheDocument();
});

test("the open tab stays as another artifact is picked, and a lineage link opens that artifact", async () => {
  const user = userEvent.setup();
  renderPage();
  const details = screen.getByRole("region", { name: "Artifact details" });

  await user.click(within(details).getByRole("tab", { name: "Provenance" }));
  await user.click(within(details).getByRole("button", { name: "plant_rc7.ifc" }));

  expect(within(details).getByRole("heading", { name: "plant_rc7.ifc" })).toBeInTheDocument();
  expect(within(details).getByRole("tab", { name: "Provenance" })).toHaveAttribute("aria-selected", "true");
  expect(within(details).getByRole("tabpanel")).toHaveTextContent("facility_requirements.pdf");
});

test("given artifacts are sorted newest first too", () => {
  const base = {
    description: "d",
    tags: [],
    render_hint: "json" as const,
    size_bytes: 10,
    origin: { kind: "upload" as const, by: "Me" },
    started_by: "Me",
    details: { format: "JSON", checksum: "sha256 0", scope: "Project", stored_in: "DeepLynx" },
    lineage: { made_from: [], used_by: [], produced: [] },
    review: { status: "uploaded" as const },
  };
  renderPage(
    <PageArtifacts
      now={Date.UTC(2026, 11, 4)}
      artifacts={[
        { ...base, artifact_id: "A", name: "older.json", created_at: "2026-12-01T00:00:00Z" },
        { ...base, artifact_id: "B", name: "newer.json", created_at: "2026-12-03T00:00:00Z" },
      ]}
    />,
  );

  const cards = within(screen.getByRole("region", { name: "Artifacts" })).getAllByRole("button");
  expect(cards.map((c) => c.textContent)).toEqual([
    expect.stringContaining("newer"),
    expect.stringContaining("older"),
  ]);
});

test("with no artifacts it shows the empty page", () => {
  renderPage(<PageArtifacts artifacts={[]} />);
  expect(screen.getByText("No artifacts yet")).toBeInTheDocument();
});
