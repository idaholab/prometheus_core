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
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { wantsComposerFocus } from "@/app/paths";
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from "vitest";
import { chatStore } from "@/features/chat";
import type { Workflow, WorkflowDetail, WorkflowInputField, WorkflowListResponse } from "@/lib/api/types";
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

/** Home, saying whether it was asked to put focus in the message box (the shell does that). */
function Home() {
  const { state } = useLocation();
  return <p data-focus-composer={wantsComposerFocus(state)}>Home page</p>;
}

/** The page at /workflows, with Home (where a run's chat shows) one route away. */
function renderPage() {
  return render(
    <Provider store={createAppStore()}>
      <MemoryRouter initialEntries={["/workflows"]}>
        <Routes>
          <Route path="/workflows" element={<PageWorkflows />} />
          <Route path="/" element={<Home />} />
        </Routes>
      </MemoryRouter>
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
    expect(inputList().getByText("• Material ID")).toBeInTheDocument();
    expect(inputList().queryByText("No inputs needed")).not.toBeInTheDocument();

    await user.click(within(card(OTHER.name)).getByRole("button", { name: "Select Template" }));

    expect(await screen.findByText("Render Patriotic PNG")).toBeInTheDocument();
    expect(screen.queryByText("Required before run")).not.toBeInTheDocument();
    expect(screen.queryByText("Pipeline Time")).not.toBeInTheDocument();
    expect(screen.getByText("Orchestrator: Active | Mode: SEQUENTIAL")).toBeInTheDocument();
    expect(screen.queryByText(/Mode: DAG/)).not.toBeInTheDocument();
    expect(inputList().getByText("No inputs needed")).toBeInTheDocument();
    expect(inputList().queryByText("• Material ID")).not.toBeInTheDocument();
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

describe("approve_and_execute", () => {
  const approve = () => screen.findByRole("button", { name: "Approve & Execute Pipeline" });
  const form = () => screen.getByRole("form", { name: "Run inputs" });
  /** The seed, with a range on its coolant temperature. */
  const RANGED: WorkflowDetail = {
    ...SEED_DETAIL,
    inputs: {
      ...SEED_DETAIL.inputs,
      required: SEED_DETAIL.inputs.required.map((f) =>
        f.id === "context.temperature_c" ? { ...f, max: 400 } : f,
      ),
    },
  };

  let runWorkflow: MockInstance<typeof chatStore.runWorkflow>;
  beforeEach(() => {
    runWorkflow = vi.spyOn(chatStore, "runWorkflow").mockResolvedValue(null);
  });
  afterEach(() => runWorkflow.mockRestore());

  test("a template with no required inputs runs at once, in a new chat on Home", async () => {
    const user = userEvent.setup();
    answerList = async () => respond(200, listed(OTHER));
    renderPage();

    await user.click(await approve());

    expect(runWorkflow).toHaveBeenCalledTimes(1);
    expect(runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ workflowId: OTHER.workflow_id, name: OTHER.name, inputs: {} }),
    );
    // Home is asked to put focus in the message box, as this page and its button go away
    expect(await screen.findByText("Home page")).toHaveAttribute("data-focus-composer", "true");
  });

  test("optional inputs go with the run only once the user has changed them", async () => {
    const user = userEvent.setup();
    const optional = (f: Partial<WorkflowInputField>): WorkflowInputField => ({
      id: "x",
      label: "X",
      input_type: "text",
      required: false,
      unit: null,
      example: null,
      ...f,
    });
    answerDetail = async () =>
      respond(200, {
        ...SEED_DETAIL,
        inputs: {
          required: SEED_DETAIL.inputs.required,
          optional: [
            optional({
              id: "grade",
              label: "Grade",
              input_type: "select",
              options: [
                { label: "SS316", value: "ss316" },
                { label: "SS304", value: "ss304" },
              ],
            }),
            optional({ id: "irradiated", label: "Irradiated", input_type: "checkbox" }),
            optional({ id: "notes", label: "Notes" }),
          ],
        },
      });
    renderPage();

    await user.click(await approve());
    const fields = within(form());
    await user.type(fields.getByLabelText("Material ID"), "SS316");
    await user.type(fields.getByLabelText("Coolant temperature (C)"), "300");
    await user.click(fields.getByRole("button", { name: "More options" }));
    await user.click(fields.getByLabelText("Irradiated"));
    await user.click(fields.getByRole("button", { name: "Run" }));

    // The select at its first option and the empty notes were never touched, so they aren't sent
    expect(runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        inputs: { material_id: "SS316", "context.temperature_c": 300, irradiated: true },
      }),
    );
  });

  test("a template with required inputs asks for them first: the required ones, the optional ones under More options", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await approve());

    expect(runWorkflow).not.toHaveBeenCalled();
    const fields = within(form());
    expect(fields.getByLabelText("Material ID")).toHaveFocus();
    expect(fields.getByLabelText("Coolant temperature (C)")).toHaveAttribute("aria-required", "true");
    expect(fields.getByLabelText("System pressure (MPa)")).not.toBeVisible();

    const more = fields.getByRole("button", { name: "More options" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await user.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(fields.getByLabelText("System pressure (MPa)")).toBeVisible();
    expect(fields.getByLabelText("Neutron flux")).toBeVisible();
    expect(fields.getByLabelText("Operating duration (h)")).toBeVisible();
    // Modify Plan stays as it was beside the form
    expect(screen.getByRole("button", { name: "Modify Plan" })).toBeEnabled();
  });

  test("Cancel closes the form without running and gives focus back to Approve & Execute", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await approve());
    await user.click(within(form()).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("form", { name: "Run inputs" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve & Execute Pipeline" })).toHaveFocus();
    expect(runWorkflow).not.toHaveBeenCalled();
  });

  test("a Run with a required field empty and a value out of range doesn't run, shows each error and focuses the first", async () => {
    const user = userEvent.setup();
    answerDetail = async () => respond(200, RANGED);
    renderPage();

    await user.click(await approve());
    const fields = within(form());
    const material = fields.getByLabelText("Material ID");
    const temperature = fields.getByLabelText("Coolant temperature (C)");
    await user.type(temperature, "900");
    await user.click(fields.getByRole("button", { name: "Run" }));

    expect(runWorkflow).not.toHaveBeenCalled();
    expect(material).toHaveFocus();
    expect(material).toHaveAttribute("aria-invalid", "true");
    expect(material).toHaveAccessibleDescription(/Enter Material ID\./);
    expect(temperature).toHaveAccessibleDescription(/Enter at most 400 C\./);

    // The errors follow the typing from then on
    await user.type(material, "SS316");
    expect(material).not.toHaveAttribute("aria-invalid");
    expect(fields.queryByText("Enter Material ID.")).not.toBeInTheDocument();
    await user.clear(temperature);
    await user.type(temperature, "300");
    expect(fields.queryByText("Enter at most 400 C.")).not.toBeInTheDocument();

    await user.click(fields.getByRole("button", { name: "Run" }));
    expect(runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: SEED.workflow_id,
        inputs: { material_id: "SS316", "context.temperature_c": 300 },
      }),
    );
  });

  test("a wrong optional value opens More options and takes focus", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await approve());
    const fields = within(form());
    await user.type(fields.getByLabelText("Material ID"), "SS316");
    await user.type(fields.getByLabelText("Coolant temperature (C)"), "300");
    await user.click(fields.getByRole("button", { name: "More options" }));
    await user.type(fields.getByLabelText("Operating duration (h)"), "1.5");
    await user.click(fields.getByRole("button", { name: "More options" }));
    await user.click(fields.getByRole("button", { name: "Run" }));

    expect(runWorkflow).not.toHaveBeenCalled();
    const duration = fields.getByLabelText("Operating duration (h)");
    expect(duration).toBeVisible();
    expect(duration).toHaveFocus();
    expect(duration).toHaveAccessibleDescription(/Enter a whole number\./);
  });

  test("while the run starts the button is busy, says so, and can't start it twice", async () => {
    const user = userEvent.setup();
    let finish!: (error: string | null) => void;
    runWorkflow.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    answerList = async () => respond(200, listed(OTHER));
    renderPage();

    const button = await approve();
    await user.click(button);
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Starting the run...");
    await user.click(button);
    expect(runWorkflow).toHaveBeenCalledTimes(1);

    await act(async () => finish(null));
    expect(await screen.findByText("Home page")).toBeInTheDocument();
  });

  test("a run that can't start shows why in the planner, and the button works again", async () => {
    const user = userEvent.setup();
    runWorkflow.mockResolvedValueOnce("Session store unavailable");
    answerList = async () => respond(200, listed(OTHER));
    renderPage();

    const button = await approve();
    await user.click(button);

    expect(await screen.findByRole("alert")).toHaveTextContent("The run didn't start");
    expect(screen.getByRole("alert")).toHaveTextContent("Session store unavailable");
    expect(screen.queryByText("Home page")).not.toBeInTheDocument();
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute("aria-busy");

    await user.click(button);
    expect(runWorkflow).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("Home page")).toBeInTheDocument();
  });

  test("a run that throws shows a general error in the planner", async () => {
    const user = userEvent.setup();
    runWorkflow.mockRejectedValueOnce(new Error("boom"));
    answerList = async () => respond(200, listed(OTHER));
    renderPage();

    await user.click(await approve());

    expect(await screen.findByRole("alert")).toHaveTextContent("The run couldn't start.");
  });

  test("a field shows its own placeholder, else its example", async () => {
    const user = userEvent.setup();
    answerDetail = async () =>
      respond(200, {
        ...SEED_DETAIL,
        inputs: {
          ...SEED_DETAIL.inputs,
          required: SEED_DETAIL.inputs.required.map((f) =>
            f.id === "material_id" ? { ...f, placeholder: "A grade from the materials database" } : f,
          ),
        },
      });
    renderPage();

    await user.click(await approve());

    const fields = within(form());
    expect(fields.getByLabelText("Material ID")).toHaveAttribute(
      "placeholder",
      "A grade from the materials database",
    );
    expect(fields.getByLabelText("Coolant temperature (C)")).toHaveAttribute("placeholder", "e.g. 300");
  });
});
