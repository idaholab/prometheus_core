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

import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Workflow, WorkflowDetail, WorkflowListResponse } from "@/lib/api/types";
import { createAppStore } from "@/lib/api/store";
import { OTHER, OTHER_DETAIL, SEED, SEED_DETAIL } from "@/test/workflowFixtures";
import { PageWorkflows } from "./PageWorkflows.tsx";

// The page reads through the real RTK Query cache; only fetch is stubbed.
const fetchMock = vi.fn<typeof fetch>();

// The seed is the golden Comprehensive Material Analysis (5 nodes, from Get Material Data to
// Synthesize Material Analysis); the other is a one-step agent-card template.
const listed = (...workflows: Workflow[]): WorkflowListResponse => ({ available: true, workflows });

const DETAILS: Record<string, WorkflowDetail> = {
  [SEED.workflow_id]: SEED_DETAIL,
  [OTHER.workflow_id]: OTHER_DETAIL,
};

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** The answers to `GET /api/workflows` and `GET /api/workflows/<id>`; a test overrides either. */
let answerList: () => Promise<Response>;
let answerDetail: (id: string) => Promise<Response>;

/** The pathnames of every request the page made, in order. */
const requested = () => fetchMock.mock.calls.map(([input]) => new URL((input as Request).url).pathname);
const detailPath = (id: string) => `/api/workflows/${id}`;

function renderPage() {
  return render(
    <Provider store={createAppStore()}>
      <PageWorkflows />
    </Provider>,
  );
}

beforeEach(() => {
  answerList = async () => respond(200, listed(SEED));
  answerDetail = async (id) =>
    DETAILS[id] ? respond(200, DETAILS[id]) : respond(404, { detail: "Workflow not found" });
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input) => {
    const req = input as Request;
    const path = new URL(req.url).pathname;
    const detail = /^\/api\/workflows\/([^/]+)$/.exec(path);
    if (req.method === "GET" && path === "/api/workflows") return answerList();
    if (req.method === "GET" && detail) return answerDetail(decodeURIComponent(detail[1]));
    throw new Error(`unexpected ${req.method} ${req.url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});

// React Flow measures its container and watches it for resizes, and jsdom has
// neither, nor modal dialogs: showModal and close just set the open attribute.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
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
  cleanup();
  vi.unstubAllGlobals();
});

const commitButtons = () =>
  within(screen.getByRole("group", { name: "Workflow actions" }))
    .getAllByRole("button")
    .map((b) => b.textContent);

test("Modify Plan's main click opens the Builder changing this run", async () => {
  const user = userEvent.setup();
  renderPage();

  await user.click(await screen.findByRole("button", { name: "Modify Plan" }));

  expect(screen.getByRole("button", { name: /Changing:/ })).toHaveTextContent("this run");
  expect(
    screen.getByText(/Changes apply to this run only\. The template \(v1\.2\.0\) is untouched\./),
  ).toBeInTheDocument();
  expect(commitButtons()).toEqual(["Save as variant", "Propose new version", "Run once"]);
  expect(screen.getByRole("region", { name: "Canvas" })).not.toHaveTextContent("Drag a skill here to begin");
});

test("Edit the template opens the Builder changing the template, and switching to this run asks first", async () => {
  const user = userEvent.setup();
  renderPage();

  await user.click(await screen.findByRole("button", { name: "More Modify Plan options" }));
  expect(screen.getByRole("menuitem", { name: /Change this run/ })).toHaveAccessibleDescription(
    "Default. Tweak steps for this run only; the template is untouched.",
  );
  await user.click(screen.getByRole("menuitem", { name: /Edit the template/ }));

  expect(screen.getByRole("button", { name: /Changing:/ })).toHaveTextContent("the template");
  // The name is PageWorkflows' BUILDER_TEMPLATE_NAME placeholder, equal to the seed's by chance;
  // PPLT-240 replaces it when the Builder loads real templates.
  expect(
    screen.getByText(
      "Editing the template. Saving creates v1.3.0 for everyone who uses Comprehensive Material Analysis.",
    ),
  ).toBeInTheDocument();
  expect(commitButtons()).toEqual(["Validate", "Save", "Run Workflow"]);

  await user.click(screen.getByRole("button", { name: /Changing:/ }));
  await user.click(screen.getByRole("menuitemradio", { name: /Change this run/ }));
  const dialog = screen.getByRole("dialog", { name: "Switch to changing this run?" });
  expect(dialog).toHaveTextContent("(1 node added, 2 wires changed)");
  await user.click(within(dialog).getByRole("button", { name: "Discard and switch" }));
  expect(commitButtons()).toEqual(["Save as variant", "Propose new version", "Run once"]);

  // The changes are gone, so going back to the template and out again doesn't ask.
  await user.click(screen.getByRole("button", { name: /Changing:/ }));
  await user.click(screen.getByRole("menuitemradio", { name: /Edit the template/ }));
  await user.click(screen.getByRole("button", { name: /Changing:/ }));
  await user.click(screen.getByRole("menuitemradio", { name: /Change this run/ }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(commitButtons()).toEqual(["Save as variant", "Propose new version", "Run once"]);
});

test("from this run or a new workflow, switching to this run doesn't ask", async () => {
  const user = userEvent.setup();
  const { unmount } = renderPage();

  await user.click(await screen.findByRole("button", { name: "Modify Plan" }));
  await user.click(screen.getByRole("button", { name: /Changing:/ }));
  await user.click(screen.getByRole("menuitemradio", { name: /Edit the template/ }));
  await user.click(screen.getByRole("button", { name: /Changing:/ }));
  await user.click(screen.getByRole("menuitemradio", { name: /Change this run/ }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  unmount();

  renderPage();
  await user.click(screen.getByRole("button", { name: "New Workflow" }));
  await user.click(screen.getByRole("button", { name: /Changing:/ }));
  await user.click(screen.getByRole("menuitemradio", { name: /Change this run/ }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(commitButtons()).toEqual(["Save as variant", "Propose new version", "Run once"]);
});

test("New Workflow opens the Builder changing the template, on an empty canvas", async () => {
  const user = userEvent.setup();
  renderPage();

  await user.click(screen.getByRole("button", { name: "New Workflow" }));

  expect(screen.getByRole("button", { name: /Changing:/ })).toHaveTextContent("the template");
  expect(screen.getByText("Drag a skill here to begin")).toBeInTheDocument();
  expect(screen.getByText("No node selected.")).toBeInTheDocument();
});

test("the commit buttons do nothing yet and log no errors", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const user = userEvent.setup();
  renderPage();

  await user.click(await screen.findByRole("button", { name: "Modify Plan" }));
  for (const name of ["Save as variant", "Propose new version", "Run once"]) {
    await user.click(screen.getByRole("button", { name }));
  }
  await user.click(screen.getByRole("button", { name: /Changing:/ }));
  await user.click(screen.getByRole("menuitemradio", { name: /Edit the template/ }));
  for (const name of ["Validate", "Save", "Run Workflow"]) {
    await user.click(screen.getByRole("button", { name }));
  }

  expect(commitButtons()).toEqual(["Validate", "Save", "Run Workflow"]);
  expect(error).not.toHaveBeenCalled();
  error.mockRestore();
});

// The Workflow Console MUST show a loading, an unavailable, an empty, an error or a success state
// for the template list, and selecting a template MUST load its detail and draw its graph.
describe("workflow_console_states", () => {
  const card = (name: string) =>
    screen.getAllByRole("article").find((a) => within(a).queryByRole("heading", { name })) as HTMLElement;
  /**
   * The definition in the row of a definition-list term, e.g. "Est. Runtime" in a card. The
   * `term` role takes no accessible name from its content, so the term is matched by its text.
   */
  const termValue = (scope: HTMLElement, term: string) => {
    const dt = within(scope)
      .getAllByRole("term")
      .find((t) => t.textContent === term) as HTMLElement;
    return within(dt.parentElement as HTMLElement).getByRole("definition");
  };

  test("a pending template list shows the loading state", () => {
    answerList = () => new Promise(() => {});
    renderPage();

    expect(screen.getByText("Loading workflow templates...")).toBeInTheDocument();
    expect(screen.queryByText("Workflow Execution Planner")).not.toBeInTheDocument();
  });

  test("an unavailable workflow library shows the unavailable alert, no cards and no planner", async () => {
    answerList = async () => respond(200, { available: false, workflows: [] });
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent("The workflow library is unavailable.");
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.queryByText("No workflow templates are available.")).not.toBeInTheDocument();
    expect(screen.queryByText("Workflow Execution Planner")).not.toBeInTheDocument();
    expect(requested()).toEqual(["/api/workflows"]);
  });

  test("an empty template list shows the empty state and no planner", async () => {
    answerList = async () => respond(200, listed());
    renderPage();

    expect(await screen.findByText("No workflow templates are available.")).toBeInTheDocument();
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Workflow Execution Planner")).not.toBeInTheDocument();
    expect(requested()).toEqual(["/api/workflows"]);
  });

  test("a failed template list shows the error alert and no planner", async () => {
    answerList = async () => respond(500, { detail: "Internal Server Error" });
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent("The workflow templates are unavailable.");
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.queryByText("Workflow Execution Planner")).not.toBeInTheDocument();
  });

  test("a backend without the workflow routes (404) shows the error alert and no planner", async () => {
    answerList = async () => respond(404, { detail: "Not Found" });
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent("The workflow templates are unavailable.");
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.queryByText("Workflow Execution Planner")).not.toBeInTheDocument();
  });

  test("two templates show two cards, the first selected, and draw its graph without a status pill", async () => {
    answerList = async () => respond(200, listed(SEED, OTHER));
    renderPage();

    expect(await screen.findByText("Get Material Data")).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(within(card(SEED.name)).getByRole("button", { name: "Selected" })).toBeInTheDocument();
    expect(within(card(OTHER.name)).getByRole("button", { name: "Select Template" })).toBeInTheDocument();
    expect(requested()).toContain(detailPath(SEED.workflow_id));
    expect(screen.getByText("Workflow Execution Planner")).toBeInTheDocument();
    expect(screen.getByText("Synthesize Material Analysis")).toBeInTheDocument();
    // The pill labels of WorkflowGraphNodes' STATUS_PILL; nothing else on the page shows them.
    for (const pill of ["Done", "Queued", "Blocked"]) {
      expect(screen.queryByText(pill)).not.toBeInTheDocument();
    }
    // The wire has no step estimate, so no agent node shows an EST row.
    expect(screen.queryByText("EST")).not.toBeInTheDocument();
  });

  test("the seed card shows its approval and runtime, and no complexity, speed-up or owner", async () => {
    renderPage();
    await screen.findByText("Get Material Data");

    const seed = card(SEED.name);
    expect(within(seed).getByText("Needs approval")).toBeInTheDocument();
    for (const complexity of ["simple", "moderate", "complex"]) {
      expect(within(seed).queryByText(complexity)).not.toBeInTheDocument();
    }
    expect(within(seed).queryByText(/faster/)).not.toBeInTheDocument();
    expect(termValue(seed, "Est. Runtime")).toHaveTextContent("4m 30s");
    expect(within(seed).queryByText("Owner")).not.toBeInTheDocument();
    expect(within(seed).queryByText(SEED.owner as string)).not.toBeInTheDocument();
  });

  test("an agent-card card shows its owner, complexity and speed-up, and no approval or runtime", async () => {
    answerList = async () => respond(200, listed(SEED, OTHER));
    renderPage();
    await screen.findByText("Get Material Data");

    const other = card(OTHER.name);
    expect(termValue(other, "Owner")).toHaveTextContent("artifact-debug-agent");
    expect(within(other).getByText("simple")).toBeInTheDocument();
    expect(within(other).getByText("2.0x faster")).toBeInTheDocument();
    expect(within(other).queryByText("Needs approval")).not.toBeInTheDocument();
    expect(within(other).queryByText("Est. Runtime")).not.toBeInTheDocument();
  });

  test("the seed plan shows that it needs approval before it runs, and its pipeline time", async () => {
    renderPage();
    await screen.findByText("Get Material Data");

    expect(termValue(document.body, "Approval")).toHaveTextContent("Required before run");
    expect(termValue(document.body, "Pipeline Time")).toHaveTextContent("4m 30s");
  });

  test("a plan without approval or runtime hides the Approval and Pipeline Time rows, and shows its mode and inputs", async () => {
    const user = userEvent.setup();
    answerList = async () => respond(200, listed(SEED, OTHER));
    renderPage();
    await screen.findByText("Get Material Data");
    const inputList = () =>
      within(screen.getByRole("heading", { name: "Input Requirements" }).parentElement as HTMLElement);
    expect(screen.getByText("Orchestrator: Active | Mode: DAG")).toBeInTheDocument();
    expect(inputList().getByText("• material_id")).toBeInTheDocument();
    expect(inputList().queryByText("No inputs needed")).not.toBeInTheDocument();

    await user.click(within(card(OTHER.name)).getByRole("button", { name: "Select Template" }));

    expect(await screen.findByText("Render Patriotic PNG")).toBeInTheDocument();
    expect(screen.queryByText("Required before run")).not.toBeInTheDocument();
    expect(screen.queryByText("Pipeline Time")).not.toBeInTheDocument();
    expect(screen.getByText("Orchestrator: Active | Mode: SEQUENTIAL")).toBeInTheDocument();
    expect(screen.queryByText(/Mode: DAG/)).not.toBeInTheDocument();
    expect(inputList().getByText("No inputs needed")).toBeInTheDocument();
    expect(inputList().queryByText("• material_id")).not.toBeInTheDocument();
  });

  test("selecting the second card loads its detail and draws its graph", async () => {
    const user = userEvent.setup();
    answerList = async () => respond(200, listed(SEED, OTHER));
    renderPage();
    await screen.findByText("Get Material Data");

    await user.click(within(card(OTHER.name)).getByRole("button", { name: "Select Template" }));

    expect(requested().at(-1)).toBe(detailPath(OTHER.workflow_id));
    expect(await screen.findByText("Render Patriotic PNG")).toBeInTheDocument();
    expect(screen.queryByText("Get Material Data")).not.toBeInTheDocument();
    expect(within(card(OTHER.name)).getByRole("button", { name: "Selected" })).toBeInTheDocument();
    expect(within(card(SEED.name)).getByRole("button", { name: "Select Template" })).toBeInTheDocument();
  });

  test.each([
    ["an unknown template (404)", 404, "Workflow not found"],
    ["an unavailable library (503)", 503, "Workflow library is unavailable"],
  ])(
    "a failed template detail for %s shows the plan error alert and keeps the cards",
    async (_, status, detail) => {
      answerDetail = async () => respond(status, { detail });
      renderPage();

      expect(await screen.findByRole("alert")).toHaveTextContent("The workflow plan is unavailable.");
      expect(within(card(SEED.name)).getByRole("button", { name: "Selected" })).toBeInTheDocument();
      expect(screen.getByText("Workflow Execution Planner")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Modify Plan" })).not.toBeInTheDocument();
    },
  );

  test("a late detail of a template no longer selected is dropped", async () => {
    // The seed's detail is held back until the second card is selected and drawn.
    let settle!: (answer: Response) => void;
    const answerOthers = answerDetail;
    answerDetail = (id) =>
      id === SEED.workflow_id ? new Promise<Response>((resolve) => (settle = resolve)) : answerOthers(id);
    const user = userEvent.setup();
    answerList = async () => respond(200, listed(SEED, OTHER));
    renderPage();
    expect(await screen.findByText("Loading the workflow plan...")).toBeInTheDocument();
    expect(requested()).toContain(detailPath(SEED.workflow_id));
    await user.click(within(card(OTHER.name)).getByRole("button", { name: "Select Template" }));
    expect(await screen.findByText("Render Patriotic PNG")).toBeInTheDocument();

    await act(async () => settle(respond(200, SEED_DETAIL)));

    expect(screen.getByText("Render Patriotic PNG")).toBeInTheDocument();
    expect(screen.queryByText("Get Material Data")).not.toBeInTheDocument();
  });

  test("reselecting a cached card draws that card's graph from the cache", async () => {
    const user = userEvent.setup();
    answerList = async () => respond(200, listed(SEED, OTHER));
    renderPage();
    await screen.findByText("Get Material Data");

    await user.click(within(card(OTHER.name)).getByRole("button", { name: "Select Template" }));
    // React Flow's root (.react-flow) inside WorkflowPlanner's WorkflowGraph. Neither renders it
    // conditionally, and a cached detail goes straight from one plan to the next with no loading
    // phase, so only LayoutWorkflowConsole's key={selectedId} gives the seed a new graph.
    const otherFlow = (await screen.findByText("Render Patriotic PNG")).closest(".react-flow");
    await user.click(within(card(SEED.name)).getByRole("button", { name: "Select Template" }));

    // The seed's graph is drawn in a new React Flow, and nothing of the other's is left.
    const seedFlow = (await screen.findByText("Get Material Data")).closest(".react-flow");
    expect(otherFlow).toBeTruthy();
    expect(seedFlow).toBeTruthy();
    expect(seedFlow).not.toBe(otherFlow);
    expect(otherFlow?.isConnected).toBe(false);
    expect(screen.getByText("Synthesize Material Analysis")).toBeInTheDocument();
    expect(screen.queryByText("Render Patriotic PNG")).not.toBeInTheDocument();
    expect(within(card(SEED.name)).getByRole("button", { name: "Selected" })).toBeInTheDocument();
    // Within the max age the seed's detail comes from the cache: it was requested once.
    expect(requested().filter((p) => p === detailPath(SEED.workflow_id))).toHaveLength(1);
    expect(requested().at(-1)).toBe(detailPath(OTHER.workflow_id));
  });
});
