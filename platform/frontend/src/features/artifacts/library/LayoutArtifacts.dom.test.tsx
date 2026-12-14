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

/* The Artifacts page as a user meets it (Figma K.1, K.4): the artifact list,
 * picking one, its header, and the empty page. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test } from "vitest";
import { LayoutArtifacts } from "./LayoutArtifacts";
import type { LibraryArtifact } from "./types";

const NOW = Date.UTC(2026, 11, 4, 12);
const HOUR = 60 * 60 * 1000;
const PATHS = { conversation: "/chat", workflows: "/flows" };

const ARTIFACTS: LibraryArtifact[] = [
  {
    artifact_id: "ART-2",
    name: "plant_rc7.ifc",
    description: "3D facility model",
    tags: [],
    render_hint: "ifc",
    size_bytes: 24.8 * 1024 * 1024,
    origin: { kind: "job", jobId: "JOB-4033", agent: "BIM & Layout Agent v1.2" },
    started_by: "Dr. A. Vance",
    created_at: new Date(NOW - 2 * HOUR).toISOString(),
  },
  {
    artifact_id: "ART-1",
    name: "sizing.json",
    description: "System sizing",
    tags: [],
    render_hint: "json",
    size_bytes: 14 * 1024,
    origin: { kind: "upload", by: "M. Ortiz" },
    started_by: "M. Ortiz",
    created_at: new Date(NOW - 3 * HOUR).toISOString(),
  },
];

/** The layout with the page's selection state, so clicking a card selects it. */
function Harness({ artifacts }: { artifacts: LibraryArtifact[] }) {
  const [selectedId, setSelectedId] = useState<string | undefined>(artifacts[0]?.artifact_id);
  return (
    <LayoutArtifacts
      artifacts={artifacts}
      selectedId={selectedId}
      onSelect={setSelectedId}
      now={NOW}
      paths={PATHS}
    />
  );
}

function renderLayout(artifacts = ARTIFACTS) {
  const element = <Harness artifacts={artifacts} />;
  const router = createMemoryRouter(
    [
      { path: "/", element },
      { path: "/chat", element: <p>Chat page</p> },
      { path: "/flows", element: <p>Workflows page</p> },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

const details = () => screen.getByRole("region", { name: "Artifact details" });

test("each card shows its kind, source, size and age", () => {
  renderLayout();

  const list = screen.getByRole("region", { name: "Artifacts" });
  const ifc = within(list).getByRole("button", { name: /plant_rc7\.ifc/ });
  expect(ifc).toHaveTextContent("3D facility model · BIM & Layout Agent v1.2");
  expect(ifc).toHaveTextContent("IFC");
  expect(ifc).toHaveTextContent("JOB-4033 · 24.8 MB");
  expect(ifc).toHaveTextContent("2h ago");

  const upload = within(list).getByRole("button", { name: /sizing\.json/ });
  expect(upload).toHaveTextContent("System sizing · uploaded by M. Ortiz");
  expect(upload).toHaveTextContent("Upload · 14 KB");
});

test("the first artifact opens with its header", () => {
  renderLayout();

  expect(screen.getByRole("button", { name: /plant_rc7\.ifc/ })).toHaveAttribute("aria-current", "true");
  expect(within(details()).getByRole("heading", { name: "plant_rc7.ifc" })).toBeInTheDocument();
  expect(details()).toHaveTextContent("ART-2 · IFC · 24.8 MB");
  expect(within(details()).getByRole("definition", { name: "Produced by" })).toHaveTextContent(
    "BIM & Layout Agent v1.2",
  );
  expect(within(details()).getByRole("definition", { name: "Job" })).toHaveTextContent("JOB-4033");
  expect(within(details()).getByRole("definition", { name: "Started by" })).toHaveTextContent("Dr. A. Vance");
  expect(within(details()).getByRole("definition", { name: "Created" })).toBeInTheDocument();
});

test("picking another card shows that artifact, and an upload names who uploaded it", async () => {
  const user = userEvent.setup();
  renderLayout();

  await user.click(screen.getByRole("button", { name: /sizing\.json/ }));

  expect(screen.getByRole("button", { name: /sizing\.json/ })).toHaveAttribute("aria-current", "true");
  expect(screen.getByRole("button", { name: /plant_rc7\.ifc/ })).not.toHaveAttribute("aria-current");
  expect(within(details()).getByRole("heading", { name: "sizing.json" })).toBeInTheDocument();
  expect(within(details()).getByRole("definition", { name: "Uploaded by" })).toHaveTextContent("M. Ortiz");
  expect(within(details()).queryByRole("definition", { name: "Job" })).not.toBeInTheDocument();
});

test("with nothing selected, the panel asks for a pick", () => {
  render(
    <RouterProvider
      router={createMemoryRouter([
        {
          path: "/",
          element: <LayoutArtifacts artifacts={ARTIFACTS} onSelect={() => {}} now={NOW} paths={PATHS} />,
        },
      ])}
    />,
  );

  expect(within(details()).getByText("No artifact selected")).toBeInTheDocument();
});

test("with no artifacts, the empty page offers chat and workflows", async () => {
  const user = userEvent.setup();
  const router = renderLayout([]);

  expect(screen.getByText("No artifacts yet")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Artifacts" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Browse workflows" }));
  expect(router.state.location.pathname).toBe("/flows");
  await router.navigate("/");
  await user.click(await screen.findByRole("button", { name: "Start from chat" }));
  expect(router.state.location.pathname).toBe("/chat");
});
