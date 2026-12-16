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
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ArtifactMeta } from "@/lib/api/types";
import { PageArtifacts } from "./PageArtifacts.tsx";

// React Flow (the Provenance tab's family tree) watches its box for resizes,
// and jsdom has no ResizeObserver.
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

vi.mock("@/features/artifacts/ArtifactViewerBody", () => ({
  ArtifactViewerBody: ({ artifact }: { artifact: ArtifactMeta }) => <p>Viewing {artifact.name}</p>,
}));

function renderPage(element = <PageArtifacts />, url = "/") {
  const router = createMemoryRouter([{ path: "/", element }], { initialEntries: [url] });
  render(<RouterProvider router={router} />);
  return router;
}

const list = () => screen.getByRole("region", { name: "Artifacts" });
const details = () => screen.getByRole("region", { name: "Artifact details" });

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

  await user.click(within(details).getByRole("tab", { name: /^Provenance/ }));
  await user.click(within(details).getByRole("button", { name: "plant_rc7.ifc" }));

  expect(within(details).getByRole("heading", { name: "plant_rc7.ifc" })).toBeInTheDocument();
  expect(within(details).getByRole("tab", { name: /^Provenance/ })).toHaveAttribute("aria-selected", "true");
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

test("the search, type and tab go in the URL, replacing the entry as you type", async () => {
  const user = userEvent.setup();
  const router = renderPage();

  await user.type(within(list()).getByRole("searchbox", { name: "Search artifacts" }), "mesh");
  await user.selectOptions(within(list()).getByRole("combobox", { name: "Artifact type" }), "VTK");
  await user.click(within(list()).getByRole("tab", { name: /Pending/ }));

  expect(router.state.location.search).toBe("?q=mesh&type=VTK&status=pending");
  // One history entry, not one per key
  expect(router.state.historyAction).toBe("REPLACE");
  expect(within(list()).getAllByRole("button")).toHaveLength(1);
  expect(within(list()).getByRole("button")).toHaveAccessibleName(/fuel_assy_mesh\.vtk/);
});

test("a linked filtered view opens filtered, with its first match selected", () => {
  renderPage(<PageArtifacts />, "/?q=report&status=approved");

  expect(within(list()).getByRole("searchbox", { name: "Search artifacts" })).toHaveValue("report");
  expect(within(list()).getByRole("tab", { name: /Approved/ })).toHaveAttribute("aria-selected", "true");
  const cards = within(list()).getAllByRole("button");
  expect(cards.map((c) => c.textContent)).toEqual([
    expect.stringContaining("mesh_quality_report.pdf"),
    expect.stringContaining("geometry_report.json"),
  ]);
  expect(within(details()).getByRole("heading", { name: "mesh_quality_report.pdf" })).toBeInTheDocument();
});

test("filtering out the selected artifact clears the selection, and it stays clear", async () => {
  const user = userEvent.setup();
  renderPage();
  expect(within(details()).getByRole("heading", { name: "modal_results.json" })).toBeInTheDocument();

  await user.click(within(list()).getByRole("tab", { name: /Uploaded/ }));
  expect(within(details()).getByText("No artifact selected")).toBeInTheDocument();
  await user.click(within(list()).getByRole("tab", { name: /All/ }));
  expect(within(details()).getByText("No artifact selected")).toBeInTheDocument();
});

test("a filter that keeps the selected artifact keeps it selected", async () => {
  const user = userEvent.setup();
  renderPage();
  await user.click(within(list()).getByRole("tab", { name: /Pending/ }));
  expect(within(details()).getByRole("heading", { name: "modal_results.json" })).toBeInTheDocument();
});

test("a type no artifact has falls back to All types, so an old link or a typo still lists everything", async () => {
  const user = userEvent.setup();
  renderPage(<PageArtifacts />, "/?type=ifc");
  const type = within(list()).getByRole("combobox", { name: "Artifact type" });

  expect(type).toHaveValue("all");
  expect(within(list()).getAllByRole("button")).toHaveLength(8);
  // Picking a real type still filters, since All types was really selected
  await user.selectOptions(type, "IFC");
  expect(within(list()).getAllByRole("button", { name: /\.ifc/ }).length).toBeGreaterThan(0);
  expect(within(list()).queryByRole("button", { name: /\.json/ })).not.toBeInTheDocument();
});

test("a lineage link to an artifact the filters hide clears them, so the list shows it", async () => {
  const user = userEvent.setup();
  const router = renderPage(<PageArtifacts />, "/?type=JSON");
  expect(within(list()).queryByRole("button", { name: /plant_rc7\.ifc/ })).not.toBeInTheDocument();

  await user.click(within(details()).getByRole("tab", { name: /^Provenance/ }));
  await user.click(within(details()).getByRole("button", { name: "plant_rc7.ifc" }));

  expect(router.state.location.search).toBe("");
  expect(within(list()).getByRole("button", { name: /plant_rc7\.ifc/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  expect(within(details()).getByRole("heading", { name: "plant_rc7.ifc" })).toBeInTheDocument();
});
