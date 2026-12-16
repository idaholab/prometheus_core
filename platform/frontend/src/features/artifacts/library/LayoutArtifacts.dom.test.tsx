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

/* The Artifacts page as a user meets it (Figma K.1, K.3, K.4): the artifact
 * list, picking one, its header and actions, its Artifact tab (viewer and
 * details) and Provenance tab, and the empty page. The viewer itself is
 * stubbed: which viewer an artifact gets is tested with the adapter. */
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ArtifactMeta } from "@/lib/api/types";
import { measureReactFlow } from "@/test/reactFlowLayout";
import type { ArtifactTab } from "./ArtifactTabs";
import {
  filterArtifacts,
  NO_FILTERS,
  searchArtifacts,
  statusCounts,
  typeOptions,
  type ArtifactFilters,
} from "./artifactLibrary";
import { LayoutArtifacts } from "./LayoutArtifacts";
import { DEFAULT_PROVENANCE_VIEW, familyTree, type ProvenanceView } from "./provenance/familyTree";
import type { LibraryArtifact } from "./types";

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

const NOW = Date.UTC(2026, 11, 4, 12);
const HOUR = 60 * 60 * 1000;
const PATHS = { conversation: "/chat", workflows: "/flows", jobsConsole: "/jobs", approvalQueue: "/queue" };
const DETAILS = { scope: "Project · MARVEL", stored_in: "DeepLynx · MARVEL files" };

const ARTIFACTS: LibraryArtifact[] = [
  {
    artifact_id: "ART-2",
    name: "plant_rc7.ifc",
    content_url: "/files/plant_rc7.ifc",
    description: "3D facility model",
    tags: [],
    render_hint: "ifc",
    size_bytes: 24.8 * 1024 * 1024,
    origin: { kind: "job", jobId: "JOB-4033", agent: "BIM & Layout Agent v1.2" },
    started_by: "Dr. A. Vance",
    created_at: new Date(NOW - 2 * HOUR).toISOString(),
    details: { format: "IFC 4 · building model", checksum: "sha256 7c1e…a04f", ...DETAILS },
    lineage: {
      made_from: [
        { artifact_id: "ART-1", name: "sizing.json" },
        { artifact_id: "ART-9", name: "facility_requirements.pdf" },
      ],
      used_by: [{ jobId: "JOB-4034", label: "Structural Analysis" }],
      produced: [{ artifact_id: "ART-3", name: "modal_results.json", pending: true }],
    },
    review: {
      status: "approved",
      checkpoint: "CKP-8850",
      by: "M. Ortiz",
      at: new Date(NOW - HOUR).toISOString(),
    },
  },
  {
    artifact_id: "ART-1",
    name: "sizing.json",
    content_url: "/files/sizing.json",
    description: "System sizing",
    tags: [],
    render_hint: "json",
    size_bytes: 14 * 1024,
    origin: { kind: "upload", by: "M. Ortiz" },
    started_by: "M. Ortiz",
    created_at: new Date(NOW - 3 * HOUR).toISOString(),
    details: { format: "JSON · system sizing", checksum: "sha256 e85f…12ab", ...DETAILS },
    lineage: { made_from: [], used_by: [], produced: [] },
    review: { status: "uploaded" },
  },
  {
    artifact_id: "ART-4",
    name: "geometry_report.json",
    no_file: true,
    description: "Geometry check",
    tags: [],
    render_hint: "json",
    size_bytes: 38 * 1024,
    origin: { kind: "job", jobId: "JOB-4028", agent: "Geometry Validator v1.1" },
    started_by: "Dr. A. Vance",
    created_at: new Date(NOW - 4 * HOUR).toISOString(),
    details: { format: "JSON · geometry check", checksum: "sha256 c03b…7f18", ...DETAILS },
    lineage: {
      made_from: [{ artifact_id: "ART-2", name: "plant_rc7.ifc" }],
      used_by: [],
      produced: [{ artifact_id: "ART-1", name: "sizing.json" }],
    },
    review: {
      status: "pending",
      checkpoint: "CKP-8852",
      assigned_to: "Reviewers · MARVEL",
      raised_at: new Date(NOW - 40 * 60 * 1000).toISOString(),
    },
  },
];

/** The layout props that don't change between tests. */
const FIXED = {
  now: NOW,
  paths: PATHS,
  projectName: "MARVEL",
  provenanceView: DEFAULT_PROVENANCE_VIEW,
  onProvenanceViewChange: () => {},
};

/** The layout with the page's filter, selection and tab state, so typing, clicking a card or a tab works. */
function Harness({ artifacts }: { artifacts: LibraryArtifact[] }) {
  const [filters, setFilters] = useState<ArtifactFilters>(NO_FILTERS);
  const [selectedId, setSelectedId] = useState<string | undefined>(artifacts[0]?.artifact_id);
  const [tab, setTab] = useState<ArtifactTab>("artifact");
  const [provenanceView, setProvenanceView] = useState<ProvenanceView>(DEFAULT_PROVENANCE_VIEW);
  return (
    <LayoutArtifacts
      {...FIXED}
      provenanceView={provenanceView}
      onProvenanceViewChange={setProvenanceView}
      library={artifacts}
      artifacts={filterArtifacts(artifacts, filters)}
      filters={filters}
      onFiltersChange={setFilters}
      counts={statusCounts(searchArtifacts(artifacts, filters))}
      typeOptions={typeOptions(artifacts)}
      selectedId={selectedId}
      onSelect={setSelectedId}
      tab={tab}
      onTabChange={setTab}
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
      { path: "/jobs", element: <p>Jobs page</p> },
      { path: "/queue", element: <p>Approval Queue page</p> },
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

// A tab may end in a count ("Provenance 9"), so match its name from the start.
const tab = (name: string) => within(details()).getByRole("tab", { name: new RegExp(`^${name}`) });
const panel = () => within(details()).getByRole("tabpanel");
const row = (label: string) => within(panel()).getByRole("definition", { name: label });

test("every artifact opens on its Artifact tab, with the Details card", () => {
  renderLayout();

  expect(
    within(details())
      .getAllByRole("tab")
      .map((t) => t.textContent),
  ).toEqual(["Artifact", expect.stringMatching(/^Provenance\d+$/)]);
  expect(tab("Artifact")).toHaveAttribute("aria-selected", "true");
  expect(panel()).toHaveAccessibleName("Artifact");
  expect(row("type")).toHaveTextContent("IFC 4 · building model");
  expect(row("size")).toHaveTextContent("24.8 MB");
  expect(row("checksum")).toHaveTextContent("sha256 7c1e…a04f");
  expect(row("scope")).toHaveTextContent("Project · MARVEL");
  expect(row("stored in")).toHaveTextContent("DeepLynx · MARVEL files");
});

test("Provenance lists what it was made from, what used it and what that produced", async () => {
  const user = userEvent.setup();
  const router = renderLayout();

  await user.click(tab("Provenance"));

  expect(panel()).toHaveAccessibleName("Provenance");
  expect(row("made from")).toHaveTextContent("2 inputs · sizing.json, facility_requirements.pdf");
  expect(row("produced")).toHaveTextContent("modal_results.json");
  expect(row("produced")).toHaveTextContent("pending");

  await user.click(within(row("used by")).getByRole("link", { name: "JOB-4034 · Structural Analysis" }));
  expect(router.state.location.pathname).toBe("/jobs");
});

/** The family tree record Export record would download, read back from its data URL. */
const exported = () => {
  const href = within(details()).getByRole("link", { name: "Export record" }).getAttribute("href")!;
  return JSON.parse(decodeURIComponent(href.replace("data:application/json;charset=utf-8,", "")));
};

// Behavior: the Provenance tab counts the nodes in the artifact's whole family
// tree, and Export record downloads the tree as shown, named for the artifact.
test("Provenance counts the family tree, and Export record downloads it", async () => {
  const user = userEvent.setup();
  renderLayout();

  const size = familyTree(ARTIFACTS, "ART-2").nodes.length;
  expect(tab("Provenance")).toHaveAccessibleName(`Provenance ${size}`);
  await user.click(tab("Provenance"));

  expect(within(details()).getByRole("link", { name: "Export record" })).toHaveAttribute(
    "download",
    "ART-2-provenance.json",
  );
  expect(exported()).toMatchObject({
    artifact: { artifact_id: "ART-2", name: "plant_rc7.ifc" },
    direction: "both",
    depth: "all",
  });
  expect(exported().nodes).toHaveLength(size);
  expect(within(details()).getByRole("group", { name: "Family tree" })).toBeInTheDocument();
});

// Behavior: Ancestors, Descendants and the depth change what the tree shows
// (and so what Export record downloads), and they stay as another artifact opens.
test("direction and depth change the tree, and stay as another artifact opens", async () => {
  const user = userEvent.setup();
  renderLayout();
  await user.click(tab("Provenance"));

  await user.click(within(details()).getByRole("radio", { name: "Ancestors" }));
  expect(exported().direction).toBe("ancestors");
  expect(exported().nodes).toHaveLength(familyTree(ARTIFACTS, "ART-2", "ancestors").nodes.length);

  await user.selectOptions(within(details()).getByRole("combobox", { name: "Depth" }), "1");
  expect(exported()).toMatchObject({ direction: "ancestors", depth: "1" });

  await user.click(within(details()).getByRole("radio", { name: "Descendants" }));
  expect(exported().nodes).toHaveLength(familyTree(ARTIFACTS, "ART-2", "descendants", "1").nodes.length);

  await user.click(
    within(screen.getByRole("tabpanel", { name: "All artifacts" })).getByRole("button", {
      name: /sizing\.json/,
    }),
  );
  expect(within(details()).getByRole("radio", { name: "Descendants" })).toBeChecked();
  expect(exported()).toMatchObject({
    artifact: { artifact_id: "ART-1" },
    direction: "descendants",
    depth: "1",
  });
});

// Behavior: a new direction or depth draws the tree afresh, so it's fitted to
// the new layout, and a record open on the old one closes.
test("a new direction closes an open record", async () => {
  // Measured nodes, so the tree's nodes show and can be picked.
  const flow = measureReactFlow();
  try {
    const user = userEvent.setup();
    renderLayout();
    await user.click(tab("Provenance"));
    const tree = within(details()).getByRole("group", { name: "Family tree" });
    const thisNode = () => within(tree).findByRole("button", { name: /^This artifact: plant_rc7\.ifc/ });
    await thisNode();
    // Let the first fit happen, as it would before anyone could pick a node.
    await waitFor(() => expect(flow.observers.some(({ targets }) => targets.has(tree))).toBe(true));
    await act(flow.settle);

    // From the keyboard, as a click on the toolbar would close the record anyway.
    await user.click(await thisNode());
    expect(within(details()).getByRole("dialog", { name: "plant_rc7.ifc" })).toBeInTheDocument();
    act(() => within(details()).getByRole("radio", { name: "Both" }).focus());
    await user.keyboard("{ArrowRight}");
    expect(within(details()).getByRole("radio", { name: "Descendants" })).toBeChecked();
    expect(within(details()).queryByRole("dialog")).toBeNull();
  } finally {
    cleanup();
    flow.restore();
  }
});

test("an artifact named in the lineage opens, and the open tab stays the same", async () => {
  const user = userEvent.setup();
  renderLayout();

  await user.click(tab("Provenance"));
  await user.click(within(row("made from")).getByRole("button", { name: "sizing.json" }));

  expect(screen.getByRole("button", { name: /sizing\.json/ })).toHaveAttribute("aria-current", "true");
  // The clicked link is gone with the old artifact, so focus moves to the one it opened.
  expect(within(details()).getByRole("heading", { name: "sizing.json" })).toHaveFocus();
  expect(tab("Provenance")).toHaveAttribute("aria-selected", "true");
  // An upload: no inputs, and nothing has used it yet.
  expect(row("made from")).toHaveTextContent("Uploaded by M. Ortiz");
  expect(row("used by")).toHaveTextContent("Not used by a job yet");
  expect(row("produced")).toHaveTextContent("Nothing yet");

  const card = screen.getByRole("button", { name: /geometry_report\.json/ });
  await user.click(card);
  // A card click leaves focus on the card.
  expect(card).toHaveFocus();
  expect(tab("Provenance")).toHaveAttribute("aria-selected", "true");
  expect(row("made from")).toHaveTextContent("1 input · plant_rc7.ifc");
  expect(row("produced")).not.toHaveTextContent("pending");

  await user.click(tab("Artifact"));
  expect(row("type")).toHaveTextContent("JSON · geometry check");
});

test("an artifact in the lineage that isn't in the list shows as text, so a card click keeps focus after it", async () => {
  const user = userEvent.setup();
  renderLayout();

  await user.click(tab("Provenance"));
  // ART-9 and ART-3 aren't listed: their names are plain text, not buttons.
  expect(within(row("made from")).getByRole("button", { name: "sizing.json" })).toBeInTheDocument();
  expect(within(row("made from")).queryByRole("button", { name: "facility_requirements.pdf" })).toBeNull();
  expect(within(row("produced")).queryByRole("button", { name: "modal_results.json" })).toBeNull();
  expect(row("produced")).toHaveTextContent("modal_results.json");

  const card = within(screen.getByRole("region", { name: "Artifacts" })).getByRole("button", {
    name: /sizing\.json/,
  });
  await user.click(card);
  expect(card).toHaveFocus();
});

test("a job's output with no recorded inputs says so", async () => {
  const user = userEvent.setup();
  const [plant] = ARTIFACTS;
  renderLayout([{ ...plant, lineage: { made_from: [], used_by: [], produced: [] } }]);

  await user.click(tab("Provenance"));
  expect(row("made from")).toHaveTextContent("No recorded inputs");
});

test("the Artifact tab shows the artifact in its viewer, above the Details card", () => {
  renderLayout();

  const viewer = within(panel()).getByRole("region", { name: "IFC viewer" });
  expect(within(viewer).getByRole("heading", { name: "IFC viewer" })).toBeInTheDocument();
  expect(viewer).toHaveTextContent("Viewing plant_rc7.ifc");
  expect(viewer.compareDocumentPosition(within(panel()).getByRole("region", { name: "Details" }))).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
});

test("a job's output links to its conversation and the Jobs Console, and downloads", async () => {
  const user = userEvent.setup();
  const router = renderLayout();

  const download = within(details()).getByRole("link", { name: "Download" });
  expect(download).toHaveAttribute("href", "/files/plant_rc7.ifc");
  expect(download).toHaveAttribute("download", "plant_rc7.ifc");

  await user.click(within(details()).getByRole("button", { name: "Open conversation" }));
  expect(router.state.location.pathname).toBe("/chat");
  await router.navigate("/");
  await user.click(await screen.findByRole("button", { name: "View job" }));
  expect(router.state.location.pathname).toBe("/jobs");
});

test("an upload has no conversation or job to open, only Download", async () => {
  const user = userEvent.setup();
  renderLayout();

  await user.click(screen.getByRole("button", { name: /sizing\.json/ }));

  expect(within(details()).queryByRole("button", { name: "Open conversation" })).not.toBeInTheDocument();
  expect(within(details()).queryByRole("button", { name: "View job" })).not.toBeInTheDocument();
  expect(within(details()).getByRole("link", { name: "Download" })).toHaveAttribute(
    "download",
    "sizing.json",
  );
});

test("a file with no viewer shows the frame's fallback with Download, not a blank area", async () => {
  const user = userEvent.setup();
  const [plant] = ARTIFACTS;
  renderLayout([
    {
      ...plant,
      artifact_id: "ART-7",
      name: "fuel_assy_mesh.vtk",
      content_url: "/files/fuel_assy_mesh.vtk",
      render_hint: "file",
    },
  ]);

  const viewer = within(panel()).getByRole("region", { name: "No preview" });
  expect(viewer).toHaveTextContent("This file can't be shown here yet");
  expect(viewer).not.toHaveTextContent("Viewing");
  expect(within(viewer).getByRole("link", { name: "Download" })).toHaveAttribute(
    "href",
    "/files/fuel_assy_mesh.vtk",
  );
  // The header's Download is there too.
  expect(within(details()).getAllByRole("link", { name: "Download" })).toHaveLength(2);
  await user.click(tab("Provenance"));
  expect(within(details()).getAllByRole("link", { name: "Download" })).toHaveLength(1);
});

test.each([
  ["no manifest", null],
  ["a body that isn't a usable manifest", { baseUrl: "/mesh/part", manifest: { files: [] } }],
])("a mesh with %s to load gets the fallback too", (_, json_body) => {
  const [plant] = ARTIFACTS;
  renderLayout([{ ...plant, name: "part.stl", render_hint: "mesh", json_body }]);

  expect(within(panel()).getByRole("region", { name: "No preview" })).toHaveTextContent(
    "This file can't be shown here yet",
  );
});

test("with no file behind it, there is no viewer and no Download", async () => {
  const user = userEvent.setup();
  renderLayout();

  await user.click(screen.getByRole("button", { name: /geometry_report\.json/ }));

  expect(within(panel()).getByRole("region", { name: "JSON viewer" })).toHaveTextContent(
    "This file isn't available here yet",
  );
  expect(within(details()).queryByRole("link", { name: "Download" })).not.toBeInTheDocument();
});

test("with nothing selected, the panel asks for a pick", () => {
  render(
    <RouterProvider
      router={createMemoryRouter([
        {
          path: "/",
          element: (
            <LayoutArtifacts
              {...FIXED}
              library={ARTIFACTS}
              artifacts={ARTIFACTS}
              filters={NO_FILTERS}
              onFiltersChange={() => {}}
              counts={statusCounts(ARTIFACTS)}
              typeOptions={typeOptions(ARTIFACTS)}
              onSelect={() => {}}
              tab="artifact"
              onTabChange={() => {}}
            />
          ),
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

test("each card shows its review status, and one waiting on a review gets the warning card", () => {
  renderLayout();

  const list = screen.getByRole("region", { name: "Artifacts" });
  const pending = within(list).getByRole("button", { name: /geometry_report\.json/ });
  expect(pending).toHaveTextContent("Pending review");
  expect(pending).toHaveAttribute("data-state", "warning");
  expect(within(list).getByRole("button", { name: /plant_rc7\.ifc/ })).toHaveTextContent("Approved");
  const upload = within(list).getByRole("button", { name: /sizing\.json/ });
  expect(upload).toHaveTextContent("Uploaded");
  expect(upload).toHaveAttribute("data-state", "neutral");
});

test("an approved artifact's strip says who approved it and links to the Approval Queue", async () => {
  const router = renderLayout();

  const strip = within(details()).getByRole("status");
  expect(strip).toHaveAttribute("data-tone", "success");
  expect(strip).toHaveTextContent(/^Approved by M\. Ortiz · .+ · CKP-8850/);
  expect(within(details()).getByText("Approved")).toBeInTheDocument();

  await userEvent.click(within(strip).getByRole("link", { name: "View decision" }));
  expect(router.state.location.pathname).toBe("/queue");
});

test("an upload's strip says who uploaded it and needs no review", async () => {
  renderLayout();
  await userEvent.click(screen.getByRole("button", { name: /sizing\.json/ }));

  const strip = within(details()).getByRole("status");
  expect(strip).toHaveAttribute("data-tone", "neutral");
  expect(strip).toHaveTextContent(/^Uploaded by M\. Ortiz · .+ · no review needed$/);
  expect(within(strip).queryByRole("link")).not.toBeInTheDocument();
  expect(within(strip).queryByRole("button")).not.toBeInTheDocument();
});

test("a pending artifact's strip shows the wait, opens its details, and goes to the Approval Queue", async () => {
  const router = renderLayout();
  await userEvent.click(screen.getByRole("button", { name: /geometry_report\.json/ }));

  const strip = within(details()).getByRole("status");
  expect(strip).toHaveAttribute("data-tone", "warning");
  expect(strip).toHaveTextContent("Waiting on a review · not yet approved for use · 40m");
  expect(within(details()).getByText("Pending review")).toBeInTheDocument();

  await userEvent.click(within(strip).getByRole("button", { name: "Details" }));
  const popover = within(strip).getByRole("dialog", {
    name: "Waiting on a review · not yet approved for use",
  });
  expect(popover).toHaveTextContent("Checkpoint CKP-8852 was raised");
  expect(within(popover).getByText("Reviewers · MARVEL")).toBeInTheDocument();

  await userEvent.click(within(strip).getByRole("button", { name: "Review in Approval Queue" }));
  expect(router.state.location.pathname).toBe("/queue");
});

test("search narrows the list as you type, by name, description, job ID or agent, and the counts follow", async () => {
  const user = userEvent.setup();
  renderLayout();
  const list = screen.getByRole("region", { name: "Artifacts" });
  const names = () =>
    within(list)
      .queryAllByRole("button", { name: /\.(ifc|json|vtk)/ })
      .map((b) => b.textContent);

  await user.type(within(list).getByRole("searchbox", { name: "Search artifacts" }), "JOB-4033");
  expect(names()).toHaveLength(1);
  expect(names()[0]).toContain("plant_rc7.ifc");
  expect(within(list).getByRole("tab", { name: /All/ })).toHaveTextContent("1");
  expect(within(list).getByRole("tab", { name: /Approved/ })).toHaveTextContent("1");
  expect(within(list).getByRole("tab", { name: /Pending/ })).toHaveTextContent("0");

  await user.clear(within(list).getByRole("searchbox", { name: "Search artifacts" }));
  await user.type(within(list).getByRole("searchbox", { name: "Search artifacts" }), "system sizing");
  expect(names()).toEqual([expect.stringContaining("sizing.json")]);
});

test("the type filter keeps one kind, and All types shows everything again", async () => {
  const user = userEvent.setup();
  renderLayout();
  const list = screen.getByRole("region", { name: "Artifacts" });
  const select = within(list).getByRole("combobox", { name: "Artifact type" });

  expect(
    within(select)
      .getAllByRole("option")
      .map((o) => o.textContent),
  ).toEqual(["All types", "IFC", "JSON"]);
  await user.selectOptions(select, "JSON");
  expect(within(list).getAllByRole("button", { name: /\.json/ })).toHaveLength(2);
  expect(within(list).queryByRole("button", { name: /plant_rc7\.ifc/ })).not.toBeInTheDocument();
  expect(within(list).getByRole("tab", { name: /All/ })).toHaveTextContent("2");

  await user.selectOptions(select, "All types");
  expect(within(list).getByRole("button", { name: /plant_rc7\.ifc/ })).toBeInTheDocument();
});

test("the status tabs show each review status with its count, and the label row says which", async () => {
  const user = userEvent.setup();
  renderLayout();
  const list = screen.getByRole("region", { name: "Artifacts" });
  const tabs = within(list)
    .getAllByRole("tab")
    .map((t) => t.textContent);
  expect(tabs).toEqual(["All3", "Pending1", "Approved1", "Uploaded1"]);
  expect(list).toHaveTextContent("All artifacts · MARVEL");

  await user.click(within(list).getByRole("tab", { name: /Pending/ }));
  const panel = within(list).getByRole("tabpanel", { name: "Pending artifacts" });
  expect(within(panel).getAllByRole("button")).toHaveLength(1);
  expect(within(panel).getByRole("button")).toHaveAccessibleName(/geometry_report\.json/);
  expect(list).toHaveTextContent("Pending artifacts · MARVEL");
});

test("with no match, the list says what was searched, and Clear search brings everything back (K.5)", async () => {
  const user = userEvent.setup();
  renderLayout();
  const list = screen.getByRole("region", { name: "Artifacts" });

  await user.type(within(list).getByRole("searchbox", { name: "Search artifacts" }), "thermal stress RC-9");
  expect(within(list).getByText("No artifacts match “thermal stress RC-9”")).toBeInTheDocument();
  expect(list).toHaveTextContent(
    "Search looks at file names, descriptions, job IDs and agent names in MARVEL.",
  );
  expect(list).toHaveTextContent("No results");
  expect(
    within(list)
      .getAllByRole("tab")
      .map((t) => t.textContent),
  ).toEqual(["All0", "Pending0", "Approved0", "Uploaded0"]);

  await user.click(within(list).getByRole("button", { name: "Clear search" }));
  expect(within(list).getByRole("searchbox", { name: "Search artifacts" })).toHaveValue("");
  expect(within(list).getAllByRole("button", { name: /\.(ifc|json|vtk)/ })).toHaveLength(3);
  // The button is gone, so focus lands on the list rather than the page
  expect(within(list).getByRole("tabpanel")).toHaveFocus();
});

test("a type with nothing in a tab says no match without a search to clear", async () => {
  const user = userEvent.setup();
  renderLayout();
  const list = screen.getByRole("region", { name: "Artifacts" });

  await user.selectOptions(within(list).getByRole("combobox", { name: "Artifact type" }), "IFC");
  await user.click(within(list).getByRole("tab", { name: /Pending/ }));
  expect(within(list).getByText("No matching artifacts")).toBeInTheDocument();
  expect(list).toHaveTextContent(
    "No IFC artifact has this status. Pick another tab, or clear the type filter.",
  );
  expect(list).not.toHaveTextContent("Search looks at");
  expect(within(list).queryByRole("button", { name: "Clear search" })).not.toBeInTheDocument();
});

test("an empty tab with every type shown points at the tabs, not a search or a filter", async () => {
  const user = userEvent.setup();
  renderLayout(ARTIFACTS.filter((a) => a.review.status !== "pending"));
  const list = screen.getByRole("region", { name: "Artifacts" });

  await user.click(within(list).getByRole("tab", { name: /Pending/ }));
  expect(list).toHaveTextContent("Nothing in MARVEL has this status yet. Pick another tab.");
  expect(list).not.toHaveTextContent("type filter");
});
