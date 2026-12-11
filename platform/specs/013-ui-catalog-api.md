# 013 - Agent, workflow and command catalog API for the UI

status: implemented
sources: backend/app/routers/agents.py, backend/app/routers/workflows.py, backend/app/routers/commands.py, backend/app/a2a_client.py (list_workflow_templates, list_commands), backend/app/contract.py (AgentStatus, AgentListResponse, Workflow, WorkflowDetail, WorkflowListResponse, SlashCommand, CommandListResponse), backend/CONTRACT.md ("Agents", "Workflows", "GET /api/commands"), backend/tests/test_agents.py, backend/tests/test_workflows.py, backend/tests/test_commands.py, backend/tests/test_a2a_client.py
depends-on: 001, 005, 012, 015, 017

## Purpose

Session-authenticated read views that let the browser show which agents are registered and up,
which workflow templates exist, and which slash commands the composer offers. Each is computed
live per request from the agent registry (spec 012) or the client-agent; the backend stores and
caches nothing.

## Requirements

- PLT-REQ-013-01: `GET /api/agents`, `GET /api/agents/{agent_name}`, `GET /api/workflows`,
  `GET /api/workflows/{workflow_id}` and `GET /api/commands` MUST require a valid session cookie
  (401 `Not authenticated` without one); any role MAY read them.
- PLT-REQ-013-02: `GET /api/agents` MUST return one `AgentStatus` per registry entry, sorted by
  `agent_name`, with `available: true` and a `checked_at` taken after the probes finished that
  every row repeats.
- PLT-REQ-013-03: An `AgentStatus` row MUST carry the card's `name`, `description`, `version`
  and `skills` (each skill reduced to `id`, `name`, `description`, `tags`), plus `registered_at`
  (null for an entry stored without one), `reachable` and `checked_at`.
- PLT-REQ-013-04: Agent catalog responses MUST NOT contain the card `url`, `static_headers` or a
  skill's `inputSchema`, and responses and log lines MUST NOT carry a `static_headers` value.
- PLT-REQ-013-05: A card field of the wrong type MUST become `""`, a skill that fails validation
  MUST be dropped on its own, and non-list `skills` MUST become `[]`, with one warning per agent
  that names a count, never card values; the other fields, skills and rows stay.
- PLT-REQ-013-06: A registry value that a hand edit broke MUST keep its row, keyed by its hash
  field, with empty card fields and `reachable: false`.
- PLT-REQ-013-07: `reachable` MUST be true only when `GET /healthz` on the origin of the card
  `url` (path, query, fragment and userinfo dropped) answers 2xx within 2 s, DNS lookup included;
  every other outcome, an empty or unparsable `url` included, MUST be false.
- PLT-REQ-013-08: The probe MUST NOT be sent to a non-`http(s)` url, or to a host any of whose
  resolved addresses is link-local, unspecified, multicast or the AWS IPv6 metadata address
  (IPv4-mapped forms included), or that resolves to nothing; such a row is `reachable: false`.
  Private and compose addresses MUST be probed.
- PLT-REQ-013-09: Probes of one list request MUST run concurrently, at most 32 open per backend
  worker across all requests; a probe that cannot start within the 2 s bound counts as unreachable.
- PLT-REQ-013-10: Probes MUST send `User-Agent: prometheus-backend-status` and no credentials.
- PLT-REQ-013-11: When Valkey fails, `GET /api/agents` MUST answer 200
  `{available: false, checked_at, agents: []}`, and `GET /api/agents/{agent_name}` MUST answer 503
  `Agent registry is unavailable`.
- PLT-REQ-013-12: `GET /api/agents/{agent_name}` MUST answer 404 `Agent '<name>' is not
  registered` for a name not in the registry.
- PLT-REQ-013-13: The workflow routes MUST read the client-agent's `GET /workflows/templates` at
  `CLIENT_AGENT_URL` with `Bearer <AGENT_SECRET>` and a 10 s timeout on every request.
- PLT-REQ-013-14: The library MUST count as unavailable when the client-agent is unreachable,
  times out, answers non-2xx or a non-object body, reports `enabled` other than `true`, or sends
  templates none of which validate (logged as an error: contract drift).
- PLT-REQ-013-15: When the library is unavailable, `GET /api/workflows` MUST answer 200
  `{available: false, workflows: []}` and `GET /api/workflows/{workflow_id}` MUST answer 503
  `Workflow library is unavailable`.
- PLT-REQ-013-16: Each template MUST be validated on its own against `WorkflowDetail`; an invalid
  one MUST be dropped with one warning naming its `workflow_id` and be absent from both routes (404).
- PLT-REQ-013-17: `GET /api/workflows` MUST list every valid template sorted by `name`, then
  `workflow_id`, with exactly the `Workflow` fields (no `inputs`, no `graph`); an empty library
  MUST answer `available: true` with `[]`.
- PLT-REQ-013-18: `GET /api/workflows/{workflow_id}` MUST return the full `WorkflowDetail`
  unchanged, and 404 `Workflow not found` for an id the library lacks.
- PLT-REQ-013-19: Every listed `workflow_id` MUST be the value `ChatMessageRequest.workflow_id`
  takes, since chat runs workflows from the same library.
- PLT-REQ-013-20: `GET /api/commands` MUST relay the client-agent's `GET /commands` rows
  (`name`, `usage`, `description`, `kind` of `builtin` or `workflow`) in the client-agent's order,
  fetched with `Bearer <AGENT_SECRET>` and a 5 s timeout, with `available: true`.
- PLT-REQ-013-21: `GET /api/commands` MUST answer 200 `{available: false, commands: []}` and log
  one warning when the client-agent is unreachable, times out, answers non-2xx, or sends a body
  that is not a JSON object, lacks `commands`, or has a row that fails `SlashCommand` validation.

## Behavior

- PLT-BEH-013-01: GIVEN three registered agents whose probes answer 200, refuse, and 500 WHEN the browser lists agents THEN only the first is `reachable: true` and all three share one `checked_at`.
- PLT-BEH-013-02: GIVEN `make clear-agent-registry` deleted the registry hash WHEN the browser lists agents THEN `agents` is empty until each agent registers again.
- PLT-BEH-013-03: GIVEN four agents, one of which hangs WHEN the list is requested THEN it answers in about one 2 s bound, with the hung agent unreachable.
- PLT-BEH-013-04: GIVEN the client-agent's golden `comprehensive_material_analysis` template WHEN it is served THEN it validates as `WorkflowDetail`, round-trips unchanged on the detail route, and lists with exactly the `Workflow` fields.

## Interfaces

- `GET /api/agents` → `AgentListResponse {available, checked_at, agents: AgentStatus[]}`.
- `GET /api/agents/{agent_name}` → `AgentStatus` | 404 | 503.
- `GET /api/workflows` → `WorkflowListResponse {available, workflows: Workflow[]}`.
- `GET /api/workflows/{workflow_id}` → `WorkflowDetail` | 404 | 503.
- `GET /api/commands` → `CommandListResponse {available, commands: SlashCommand[]}`.
- `A2AClient.list_workflow_templates()`, `A2AClient.list_commands()`: GET on the client-agent,
  raise `httpx.HTTPStatusError` on non-2xx and `ValueError` on a non-object body.
- Field-level schemas: `backend/CONTRACT.md` and `backend/app/contract.py`. The workflow template
  and graph format, and the library's `GET /workflows/templates`, are spec 017; the client-agent's
  `GET /commands` and command order are spec 015.
- Env: `CLIENT_AGENT_URL`, `AGENT_SECRET`.

## Constraints

- `reachable` means "HTTP server up": the SDK's `/healthz` is fixed, so it says nothing about
  whether A2A calls succeed.
- The backend does not depend on the client-agent; these routes degrade instead of failing.

## Out of scope / Non-goals

- The frontend views that render these lists (specs 018, 019).
- Workflow runs: `/api/workflow-runs` is reserved and not built.

## Open questions

- The stored `agent_health` that PR #451 planned to replace the live probe is not built.
- The registry is the probe's trust boundary: any `AGENT_SECRET` holder picks the card `url` the
  backend probes (private addresses included).

No test yet: PLT-REQ-013-19.
