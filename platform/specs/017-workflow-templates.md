# 017 - Workflow templates

status: implemented
sources: agents/client-agent/workflow_library/ (schema, compiler, binding, executor, graph, naming, registry, health), agents/client-agent/workflows/, agents/client-agent/orchestrator/service.py (/workflows/* routes), agents/client-agent/orchestrator/agent_loop.py (workflow tools), docs/docs/workflow-templates.md, agents/client-agent/tests/test_workflow_library.py, test_workflow_templates.py, test_workflow_source_health.py, tests/golden/
depends-on: 012, 015

## Purpose
A workflow template is a versioned, declarative chain of specialist skills (YAML in the
client-agent, or shipped in an agent card). The client-agent compiles templates into one registry
that chat runs as LLM tools and the backend serves to the Workflow Console (spec 013).

## Requirements
- PLT-REQ-017-01: A template MUST declare `id`, `name`, `version`, `description` and `steps`, each
  step with a unique `id` and a `skill_id`; every other section is optional with schema defaults.
- PLT-REQ-017-02: Compilation MUST fail on no steps, duplicate step ids, unknown `depends_on`, or a cycle.
- PLT-REQ-017-03: A step with an undiscovered `skill_id` MUST fail compilation in strict mode, else warn.
- PLT-REQ-017-04: The compiled required inputs MUST be the sorted union of `inputs.required`, every
  `input.*` binding that is neither marked `optional` (optionality is inherited from an enclosing
  binding node) nor listed in `inputs.optional`, and every required skill-schema field bound from
  `input.*` or from a `context.*` path that no ancestor step writes with `to_context`.
- PLT-REQ-017-05: A required skill field bound by `literal` or `step.*` MUST NOT become an input.
- PLT-REQ-017-06: A param node `{from: <source>}` MUST resolve `input.<path>`, `context.<path>` or
  `step.<step_id>.<path>` (dotted keys, digit tokens index lists); `{literal: v}` and any non-dict
  value MUST pass through unchanged, and nested dicts and lists MUST resolve element-wise.
- PLT-REQ-017-07: A binding whose source resolves to nothing MUST be omitted from the step payload.
- PLT-REQ-017-08: The registry MUST load every `*.yaml` and `*.yml` file in `WORKFLOW_LIBRARY_DIR`
  plus every entry of each discovered agent card's `workflows` list, collecting a per-source error
  for anything that fails to parse or compile without dropping the other templates.
- PLT-REQ-017-09: A card template MUST default `metadata.owner` and `metadata.source_agent_id` to
  the agent id and `metadata.source_agent_url` to its direct URL (else card `url`), and MUST report
  `source: agent_card`; YAML templates MUST report `source: local`.
- PLT-REQ-017-10: The registry key MUST be `<id>:<version>`; a second template with a taken key
  MUST be rejected with a `duplicate workflow key` error, so a local template wins over a card's.
- PLT-REQ-017-11: A lookup without version MUST return the highest version, numerically (1.10.0 > 1.2.0).
- PLT-REQ-017-12: A refresh MUST swap in a complete new snapshot and return `count`, `errors`, `checksum`.
- PLT-REQ-017-13: The input form MUST list each required input absent from the given params and
  context, labelled from `ui.input_overrides`, else the skill schema, else the path (`source`
  `workflow_override`/`agent_card`/`fallback`), appending `Unit: <unit>.` when not yet mentioned.
- PLT-REQ-017-14: The wire template MUST contain every `WorkflowDetail` key (spec 013), with `name`,
  `summary` and `category` taken from `ui` with fallbacks to `name`, `description` and `General`.
- PLT-REQ-017-15: The template graph MUST have one `skill` node per step, labelled with the
  serving capability's skill name and agent registry key (else the step id and null), and one
  input per flattened param leaf with its source and an `optional` flag that is false for a
  required `input.*` source.
- PLT-REQ-017-16: Each `step.<id>.*` source MUST yield one `data` edge per (from-node, port), and
  each `depends_on` entry no data source names MUST yield one `order` edge; edge ids MUST be
  `<workflow_id>-e<n>` numbered from 1 in step order, data edges before order edges.
- PLT-REQ-017-17: `agent_count` MUST count the distinct agents serving steps; `checkpoint_count` is 0.
- PLT-REQ-017-18: The executor MUST run one ready step at a time in `sequential` mode and up to
  `max_concurrency` ready steps at once in `parallel` and `dag` modes, never before all of a
  step's dependencies have succeeded.
- PLT-REQ-017-19: A step that raises MUST be recorded as `failed` without cancelling the steps
  running beside it; steps depending on a failed or blocked step MUST become `blocked`.
- PLT-REQ-017-20: With `on_error: fail_fast` the first failure MUST stop scheduling and block every
  pending step; with `continue_with_partial` independent steps MUST still run.
- PLT-REQ-017-21: A step answering `input_required` MUST stop scheduling; every such step of the batch
  MUST be listed in `input_required_steps` with its A2A/task-graph resume ids; dependents block.
- PLT-REQ-017-22: Steps passed in `completed_steps` MUST NOT be invoked again; their results and
  `to_context` outputs MUST feed later steps as if they had just run.
- PLT-REQ-017-23: Every step payload MUST carry `conversation_id` and, unless bound, `artifacts` from
  `context.artifacts`; recorded step `params` MUST exclude these and `_`-prefixed keys.
- PLT-REQ-017-24: A step `outputs` entry MUST write the step result (or its `from` path) to its
  `to_context` path, where later steps read it as `context.<path>`.
- PLT-REQ-017-25: The final output MUST come from `outputs.final.from`, else the first `is_final`
  step, else the last step; `success` MUST be false when any step failed.
- PLT-REQ-017-26: The newest version of each template MUST be an LLM tool `workflow_<slug>` (lowercase,
  non-alphanumerics as `_`; over 64 chars, cut with an 8-hex sha1 suffix) whose parameters are the
  input-form fields and whose approval flag is `metadata.requires_approval`.
- PLT-REQ-017-27: A `/command` MUST resolve to the template whose id or id slug it equals, else to
  the only template with a matching alias (id, last dotted segment of id, `name`, `ui.display_name`,
  each lower-cased and slugged); an ambiguous alias MUST resolve to nothing.
- PLT-REQ-017-28: Before a card template runs, the client-agent MUST `GET <source_agent_url>/healthz`
  (3 s, no `/health` fallback) and refuse the run (start route: 409) on a missing URL, a request
  error, a non-2xx status or `ok: false`; local templates MUST skip the check.
- PLT-REQ-017-29: `GET /workflows/templates` MUST return the newest version of each id, sorted by
  id, as wire templates with the registry errors, and MUST require the `AGENT_SECRET` bearer.
- PLT-REQ-017-30: With `ENABLE_WORKFLOW_LIBRARY` false, the catalog and templates routes MUST answer
  `enabled: false` with no workflows, and the input-form and start routes MUST answer 404.
- PLT-REQ-017-31: `tests/golden/comprehensive_material_analysis.template.json` MUST equal the wire
  template built from the shipped YAML and the in-tree agent cards.
- PLT-REQ-017-32: A step whose `when.not_in_context` path already exists in the context MUST be
  marked `skipped` and not invoked.

## Behavior
- PLT-BEH-017-01: GIVEN the shipped `comprehensive_material_analysis` WHEN shaped for the wire THEN it has 5 nodes, 3 order edges from `retrieve_material`, and 4 data edges into `synthesize_report` on `tool_results.*` ports.
- PLT-BEH-017-02: GIVEN a sequential template whose first step needs input WHEN executed THEN only that step is invoked, it is `input_required`, and its dependent is `blocked`.
- PLT-BEH-017-03: GIVEN a resumed run with one succeeded and one failed step WHEN continued THEN only the remaining runnable step is invoked and the failed step's dependent is `blocked`.
- PLT-BEH-017-04: GIVEN a card template whose provider answers 503 on `/healthz` WHEN started THEN the call fails with that message and no step runs.
- PLT-BEH-017-05: GIVEN `artifact_debug.patriotic_usa_png` WHEN shaped THEN its one edge is an order edge and `convert_to_png.artifact_id` has source `context.usa_svg_artifact_id`.

## Interfaces
- Client-agent routes (bearer `AGENT_SECRET`): `GET /workflows/catalog` → `{enabled, workflows: [card], errors}`;
  `GET /workflows/templates` → `{enabled, workflows: [WorkflowDetail], errors}`;
  `GET /workflows/{id}/input-form?version&conversation_id` → `{workflow_id, workflow_version, fields}` | 404 | 500;
  `POST /workflows/{id}/start {query, conversation_id, workflow_version, inputs, artifacts}` → chat response | 404 | 409.
- Env: `ENABLE_WORKFLOW_LIBRARY` (default true), `WORKFLOW_LIBRARY_DIR` (default `/app/workflows`),
  `WORKFLOW_LIBRARY_STRICT` (default false). Refresh runs on discovery (spec 015). Agents ship
  templates in their card's `workflows` list (the SDK merges an agent's `workflows/` dir).
- Executor result: `workflow_id, workflow_version, step_statuses, step_results, errors,
  input_required_steps, final_output, context_delta, success, completed_at`. Step statuses:
  `pending, running, succeeded, failed, blocked, skipped, input_required`.

## Constraints
- Templates are read-only at runtime: nothing in the platform writes or edits them.

## Out of scope / Non-goals
- Tool-loop handling of workflow calls (approval, forms, resume): spec 015. Workflow runs and
  their storage; the Workflow Console and Builder UI (spec 018).

## Open questions
- `matching` (patterns, priority, semantic fallback) is compiled but never used; docs call it legacy.
- A step that depends on a `skipped` step ends `blocked`, since only `succeeded` unblocks dependents.
- A non-optional binding with no value is dropped silently; `optional` only affects derivation.
- `comprehensive_material_analysis` always ships but needs debug-agent skills; without
  `DEBUG_AGENTS` it still compiles (non-strict) and is advertised as a tool.
- The workflow I/O rework (graph-derived ultimate inputs/outputs, "slug" intermediate artifacts,
  PPLT-521..527) is not merged and not specified here.
- Docs say only DAG mode enforces dependencies; the code enforces them in `parallel` mode too.

No test yet: PLT-REQ-017-03, PLT-REQ-017-07, PLT-REQ-017-25, PLT-REQ-017-32.
