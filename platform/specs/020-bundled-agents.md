# 020 - Bundled specialist and debug agents and the e2e stub

status: implemented
sources: agents/synthesis-agent/, agents/debug-agents/{artifact-debug,code-render-debug,corrosion,material-data,radiation,thermal,thread-pattern}-agent/, agents/optional/osti-research-agent/, e2e/stub-client-agent/, docker-compose.e2e.yml, each agent's agent_card.json and tests/
depends-on: 010, 012, 015, 017

## Purpose
The agents shipped in `platform/` give the orchestrator real skills to call, give developers
deterministic artifacts and long-running tasks to test against, and let the browser e2e suite run
a chat without an LLM. This spec covers the contract each one offers, not its science.

## Requirements
- PLT-REQ-020-01: Every bundled agent MUST be a `PrometheusAgent` that serves its `agent_card.json`
  (non-empty `skills`, `streaming: true`, `pushNotifications: false`) and builds its app without
  registering.
- PLT-REQ-020-02: Every card skill MUST declare `id`, `name`, `description`, `usage_notes`,
  `requires_approval`, `expected_duration_seconds` and `output_format`.
- PLT-REQ-020-03: A multi-skill agent MUST select its behaviour from the invoked `skill_id` that the
  SDK injects into params, not from which params are present.
- PLT-REQ-020-04: Agents under `agents/debug-agents/` MUST join a stack only when `DEBUG_AGENTS` is
  true, and agents under `agents/optional/` only when `OPTIONAL_AGENTS` is true; both default false.
- PLT-REQ-020-05: `synthesize_material_analysis` MUST return `{"error": ...}` without calling the
  LLM when `material_id` is missing or `tool_results` is not a non-empty object.
- PLT-REQ-020-06: On success `synthesize_material_analysis` MUST return one JSON object stamped
  with `material_id`, `analysis_type: synthesis`, `timestamp` and `model_used`; on an LLM failure
  it MUST return an `error` that echoes `tool_results`.
- PLT-REQ-020-07: The material-data agent MUST offer `list_materials` (no input; returns
  `materials` and `count`) and `get_material_data`, `get_material_properties`,
  `get_material_history`, `get_regulatory_limits`, which MUST return an `error` plus
  `available_materials` for a missing or unknown `material_id`.
- PLT-REQ-020-08: The corrosion, radiation and thermal agents MUST answer a call without
  `material_id` with INPUT_REQUIRED naming `material_id` and return `{"status": "input_required"}`;
  the thermal agent MUST do the same for a missing `temperature_c`.
- PLT-REQ-020-09: Those three agents MUST read operating conditions from `params.context` or from
  top-level params, a top-level value winning, so a resumed call needs no saved agent state.
- PLT-REQ-020-10: On success those three agents MUST emit a cataloged JSON artifact with
  `json_type` `prometheus.{corrosion_analysis|radiation_damage|thermal_analysis}.result.v1` and
  return the analysis with `analysis_type`, `skill_id`, `message` and `report`.
- PLT-REQ-020-11: `create_svg_artifact` MUST require `word` and DeepLynx credentials (else return
  `status: error` with a message), upload an `image/svg+xml` file via `send_deeplynx_artifact`,
  and return `status: created` with `artifact_id` and `artifact_uri`.
- PLT-REQ-020-12: `convert_svg_to_png` MUST accept only the `artifact_id` of an SVG artifact in the
  same conversation, upload an `image/png` artifact whose metadata names `source_artifact_id`, and
  return `status: converted`; otherwise it MUST return `status: error`.
- PLT-REQ-020-13: `create_json_artifact` MUST require `json_type` and an object `payload` (default
  provided when absent), register and emit one inline JSON artifact, and return `status: created`.
- PLT-REQ-020-14: The artifact-debug agent MUST ship the `artifact_debug.patriotic_usa_png`
  template (SVG then PNG) in its card's workflows (spec 017).
- PLT-REQ-020-15: The code-render agent MUST offer one `render_<language>_sample` skill per checked-in
  sample, each returning one inline text artifact whose bytes are identical for identical inputs.
- PLT-REQ-020-16: Code-render inputs MUST be validated: `lines` 0..20000 (cut or pad the sample),
  `routing` `both|extension|mime` (default `both`; `mime` uses the neutral name `sample` and errors
  when no MIME routes the language to the code viewer), `display` `inline|panel` (`panel` sets
  `metadata.display: panel`); an invalid value MUST return `status: error` and emit nothing.
- PLT-REQ-020-17: A code-render result MUST carry `status: created`, `artifact_id`, `artifact_name`,
  `mime_type`, `routing`, `display`, `line_count` and `sha256`; an unknown skill MUST be an error
  listing the available skills.
- PLT-REQ-020-18: `run_blocking_task` MUST block a worker thread for `duration_seconds` (default 60,
  clamped to 1..600) while streaming status updates, emit a `prometheus.debug.blocking_summary.v1`
  JSON artifact, and return `status: success` with `requested_seconds` and `elapsed_seconds`.
- PLT-REQ-020-19: `run_background_task` MUST first declare itself long-running (a status with
  `metadata.background: true`) and then return the same result with `background: true`.
- PLT-REQ-020-20: `search_literature` MUST require `question` (else return `status: error`), send its
  progress as A2A v1 task-state status updates, and return `status: completed` with `answer` and
  `provenance`, marking a knowledge-base answer `source: knowledge_base, cached: true`.
- PLT-REQ-020-21: The e2e stub MUST answer every `answer_chat` call with a `ConversationResponse` of
  status `answer`, never calling an LLM, after exactly one status update `Stub agent is answering.`
- PLT-REQ-020-22: A stub prompt containing none of `mesh`, `ifc`, `diagram`, `json` MUST get the
  fixed text `This is the e2e stub agent. It gives this same answer to every message.` and no artifact.
- PLT-REQ-020-23: A stub prompt naming a sample keyword (checked in that order) MUST get that
  shared viewer sample as one artifact in both `new_artifacts` and `artifacts`, with a per-turn
  unique id `e2e-<keyword>-<12 hex>`: `part.stl` (`model/stl`), `model.ifc` (`model/ifc`) and
  `results.json` (`application/json`) by `uri` under `SAMPLES_BASE_URL`, and `diagram.mmd`
  (`text/x-mermaid`) inline as `json_body.diagram`.
- PLT-REQ-020-24: The stub MUST serve its samples over plain HTTP on `SAMPLES_PORT` without a token
  while its A2A port keeps bearer auth, and MUST use the conversation id from params, else the A2A
  context id.
- PLT-REQ-020-25: The stub MUST NOT write a DeepLynx execution record.

## Behavior
- PLT-BEH-020-01: GIVEN the thermal agent WHEN called with `material_id` but no temperature THEN it emits INPUT_REQUIRED for `temperature_c`; WHEN re-sent with `temperature_c: 450` THEN it analyses at 450 without loading saved state.
- PLT-BEH-020-02: GIVEN the e2e stack WHEN a user sends "show me the mesh" THEN the backend fetches `part.stl` from the stub's samples server and the reply carries one mesh artifact.
- PLT-BEH-020-03: GIVEN a code-render call with `lines: 0` WHEN run THEN the artifact is empty but keeps its name and MIME type.

## Interfaces
- Registry keys (card name lower-cased, spaces as hyphens): `synthesis-agent`,
  `material-data-agent`, `corrosion-analysis-agent`, `radiation-damage-analysis-agent`,
  `thermal-analysis-agent`, `artifact-debug-agent`, `code-render-debug-agent`,
  `thread-pattern-debug-agent`, `osti-research-agent`, `stub-client-agent`.
- Skills needing approval: all corrosion and radiation skills; `calculate_thermal_fatigue`, `assess_creep`.
- Env: `DEBUG_AGENTS`, `OPTIONAL_AGENTS`; stub: `AGENT_PORT` (8000), `SAMPLES_PORT` (8100),
  `SAMPLES_BASE_URL`, `SAMPLES_DIR`. `E2E_TESTING=true` adds `docker-compose.e2e.yml`, which points
  the backend's `CLIENT_AGENT_URL` at the stub.

## Constraints
- How compose files are discovered and merged is build/run (out of this spec folder).
- Debug-agent analyses are LLM-generated mock science; only their envelopes are contract.

## Out of scope / Non-goals
- Scientific content, prompts and the material database; OSTI search, ranking and memory internals.
- The client-agent (specs 015, 016) and the SDK base class (`sdk/specs`).

## Open questions
- The stub replaces the SDK-internal `create_executor` to skip the DeepLynx record (PPLT-389).
- The stub saves no conversations, so chat history is not covered end to end.
- `PROMETHEUS_DEBUG` (root CLAUDE.md) is read by nothing in `platform/`; `DEBUG_AGENTS` is the switch.
- `platform/CLAUDE.md` lists `data-agent` (the compose service name) and omits `thread-pattern-debug-agent`.
- Thermal skills declare no `inputSchema`, so workflow input derivation (spec 017) cannot see them.
- `comprehensive_material_analysis` (spec 017) depends on debug agents but always ships.

No test yet: PLT-REQ-020-02, PLT-REQ-020-06, PLT-REQ-020-10, PLT-REQ-020-12, PLT-REQ-020-13, PLT-REQ-020-19.
