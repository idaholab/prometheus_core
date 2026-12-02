# 015 - Client-agent orchestration loop

status: implemented
sources: agents/client-agent/agent.py, agents/client-agent/orchestrator/ (service, chat_flow, agent_loop, skills, hooks, runtime, debug_commands), agents/client-agent/tool_discovery.py, agents/client-agent/capability_cache.py, agents/client-agent/param_schema.py, agents/client-agent/prompts/orchestrator_system.txt, docs/docs/dev-docs/agent-loop-orchestration.md, agents/client-agent/tests/ (test_agent_loop, test_hooks, test_service, test_tool_discovery, test_commands_endpoint, test_forget_command, test_tasks_command, test_build_app, test_llm_client, test_chat_title)
depends-on: 012, 016, 017

## Purpose
The client-agent turns a chat request into specialist work: an LLM tool-calling loop over every
discovered skill and workflow, pausing for forms or approval and resuming on the next request.

## Requirements
- PLT-REQ-015-01: The tool catalog MUST hold one tool per capability, one per workflow id (newest
  version, only with `ENABLE_WORKFLOW_LIBRARY`; spec 017), and `ask_user`.
- PLT-REQ-015-02: An advertised parameter schema MUST be a top-level `type: object`, MUST drop `x_*`
  and `x-*` keywords at every depth, MUST omit `artifacts` and `conversation_id`, and MUST add an
  artifact-id hint to artifact-reference fields. An approval-gated tool's description MUST say so.
- PLT-REQ-015-03: A call to an unknown tool, with unparseable arguments, with schema violations other
  than missing required fields, with an artifact id absent from the catalog, or missing a required
  non-user input (`readOnly`, or `x_input_source` runtime/internal/derived/system/agent) MUST NOT
  run and MUST return a `failed` tool result to the model instead of asking the user.
- PLT-REQ-015-04: A call missing user-facing required inputs MUST pause as `needs_info` with one typed
  question per missing path (enum: select, number/integer: number, boolean: checkbox, else text).
  Artifact-reference inputs MUST NOT be asked of the user.
- PLT-REQ-015-05: Form answers MUST match by dotted path or leaf name and be coerced to the field
  type; a blank or unparseable value MUST count as absent so the form asks again. The call MUST be
  re-validated before it runs.
- PLT-REQ-015-06: `ask_user` questions MUST need a non-empty `field` and `question`; `options` MUST
  make a select; a question MUST stay required unless it carries the literal `required: false`.
- PLT-REQ-015-07: A batch containing a `requires_approval` skill or workflow MUST pause as `plan_ready`
  before any call runs. `plan_approved` MUST release it; `plan_rejected` MUST close every unfinished
  call as `rejected` and answer without an LLM call.
- PLT-REQ-015-08: A free-text reply while calls are pending MUST answer `ask_user` calls and close
  every other unfinished call as `not_executed`, then continue the loop.
- PLT-REQ-015-09: A specialist `INPUT_REQUIRED` MUST pause as `needs_info` with its hint as message.
  The resume MUST merge the answers into the arguments and re-send all of them on the same A2A
  context id, task id and Task Graph node. Inputs marked `resolvable_from_context` MUST be filled
  from the arguments or conversation context and auto-resumed once without asking.
- PLT-REQ-015-10: Every argument MUST carry a source (`model`, `user`, `context`), sent to the agent
  as message metadata `inputSources`, never as a parameter. When any input is not from the model,
  the tool result MUST list those `inputs` (at most 2000 characters) and all `input_sources`.
- PLT-REQ-015-11: Ready calls of one batch MUST run concurrently; one failing call MUST NOT fail its
  siblings; the transcript MUST get exactly one tool result per call, in call order.
- PLT-REQ-015-12: The loop MUST end only on a response without tool calls; an empty answer or 12 LLM
  turns MUST end as `error`, leaving a provider-valid transcript.
- PLT-REQ-015-13: A skill tool result MUST be compact JSON: `status`, `summary` (at most 2000
  characters), `artifacts` (id, name, mime type, description) and the rest as `result` (at most
  6000). A final answer MUST map to `completed` (with `report`, `tool_results`) when a skill ran
  this turn, else to `answer`.
- PLT-REQ-015-14: An explicit workflow selection (`workflow_id`, or `/<workflow-slug>` without
  arguments) MUST inject a call to that workflow's tool with the form values as user-sourced
  arguments and no LLM routing; with free-text arguments it MUST hint the tool in the user message
  instead. An unknown workflow MUST answer `error` "Workflow '<id>' is unavailable.".
- PLT-REQ-015-15: Dispatch MUST go to `{REGISTRY_URL}/a2a/{agent_name}` (spec 012) with
  `Bearer AGENT_SECRET` and `A2A-Version: 1.0`, using `SendStreamingMessage` when the card declares
  `capabilities.streaming`, else `SendMessage`, with `skillId` and the caller's identity token in
  metadata, the conversation id as `contextId`, and non-`_` parameters as one JSON text part.
- PLT-REQ-015-16: A reply MUST be rejected unless its state is an exact `TASK_STATE_*` value with one
  status part; an `INPUT_REQUIRED` reply MUST use `Part.data` holding exactly `missing_inputs` and
  a non-empty `hint`, each descriptor with the canonical fields.
- PLT-REQ-015-17: Each dispatch MUST emit "Invoking '<skill>'." then "'<skill>' completed." or
  "'<skill>' failed: <reason>", the reason one line of at most 200 characters, for error results
  and exceptions alike.
- PLT-REQ-015-18: Discovery MUST list agents from `GET {REGISTRY_URL}/v1/agents` and take each full
  card from the agent (`/api/agent-card`, `/.well-known/agent-card.json`, `/.well-known/agent.json`),
  else the gateway, else the registry entry, excluding the client-agent itself.
- PLT-REQ-015-19: The capability cache MUST live in Valkey (`capability_cache:v4:*`, 60 s) with an
  in-process fallback; a failed refresh MUST keep the previous entries. Tools, cache and workflow
  library MUST refresh together under one lock at startup, every `DISCOVERY_REFRESH_SECONDS`
  (default 300, minimum 30), on `POST /discovery/refresh`, and before a turn when tools are unloaded.
- PLT-REQ-015-20: The process-wide call hook MUST see `on_request`, `on_event` (sync), `on_result` and
  `on_error` per dispatch attempt, never the reserved keys (`conversation_id`, `_`-prefixed), which
  are re-applied afterwards so a hook can neither drop nor forge them.
- PLT-REQ-015-21: A hook that raises, returns a non-dict or exceeds 10 s MUST be logged and the value
  passed through. `set_call_hook` MUST raise `ValueError` for an async `on_event` or a sync
  `on_request`/`on_result`/`on_error`/`on_turn`.
- PLT-REQ-015-22: `on_turn` MUST fire once per loop outcome, after the turn is stored, with a deep copy
  of transcript, tool results and inputs; never for slash commands, plan rejection, unavailable
  workflows, nothing-awaiting or empty requests, or a mid-loop crash.
- PLT-REQ-015-23: A query starting with `/` MUST be answered without the LLM as `answer` with
  `message_metadata.slash_command`; names are case-insensitive, a bare `/` means `help`. Built-ins
  are `agents`, `artifacts`, `forget`, `help`, `tasks [id]`, `workflows`; an unknown non-workflow
  command MUST list them. Slash commands MUST skip upload handling and the lazy refresh.
- PLT-REQ-015-24: `/forget` MUST delete only `osti:factoid:*`, `osti:paper:*:facts` and
  `osti:topic:*:factoids` and report the facts deleted. `/tasks` MUST render the task trees (spec
  016) with total and active counts; `/tasks <id>` MUST accept an id prefix.
- PLT-REQ-015-25: `GET /commands` MUST return `{commands: [{name, usage, description, kind}]}`: the
  built-ins in `/help` order, then one `workflow` row per slug that dispatch resolves, skipping
  built-in names, described by the workflow summary or else its display name.
- PLT-REQ-015-26: Every client-agent HTTP route except `/healthz` and the agent card MUST answer 401
  without `Bearer AGENT_SECRET`.
- PLT-REQ-015-27: A new conversation MUST get one title from the `small` flavor, at most 60
  characters; a failure MUST leave it unset and never fail the turn. Status updates MUST stream to
  the active A2A request in emit order.

## Behavior
- PLT-BEH-015-01: GIVEN `create_svg_artifact` and `convert_svg_to_png` WHEN the user asks for a PNG
  of a word THEN the first call's artifact id is passed to the second and the turn is `completed`.
- PLT-BEH-015-02: GIVEN a skill needing `temperature_c` WHEN the model omits it THEN the turn is
  `needs_info`; WHEN the user answers "550" THEN the call runs with 550.0 sourced `user`.

## Interfaces
- A2A `POST /`: `ConversationRequest` -> `ConversationResponse` (`prometheus_api.contract`; statuses
  `answer`, `completed`, `needs_info`, `plan_ready`, `error`, `backgrounded`) plus
  `artifacts`/`new_artifacts` (spec 016). Routes: `GET /commands`,
  `POST /discovery/refresh`; `/workflows/*` belong to spec 017, `/uploads/stage` to spec 016.
- `hooks.CallHook`, `AgentCallContext`, `TurnContext`, `DispatchError`, `set_call_hook()`.
- Env: `AGENT_SECRET`, `REGISTRY_URL`, `DISCOVERY_REFRESH_SECONDS`, `ENABLE_WORKFLOW_LIBRARY`,
  `EXTERNAL_AGENT_URL`. Valkey: `agent:status:{conv}`, `agent:status_history:{conv}` (300, 900 s).

## Constraints
- Card `inputSchema`s MUST keep the top level free of `oneOf`, `anyOf`, `allOf`, `enum`, `const`,
  `not`; variants are separate skills (platform/AGENTS.md). Flavor `medium`; dispatch timeout 900 s.

## Out of scope / Non-goals
- Workflows (017); persistence, task graph, artifacts, uploads (016); backend relay (006, 013).

## Open questions
- The combinator rule is not enforced: other top-level schema keywords are copied unchanged.
- A multi-`material_ids` call fans out per material: skill-specific logic in a generic layer.
- No test yet: PLT-REQ-015-19.
