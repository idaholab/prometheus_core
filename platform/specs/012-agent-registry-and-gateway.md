# 012 - Agent registry and A2A gateway

status: implemented
sources: backend/app/routers/agent_registry.py, backend/app/agent_store.py, backend/app/agent_identity.py, backend/app/config.py (agent_secret, agent_identity_source), backend/app/config.yml, backend/tests/test_agent_registry.py, backend/tests/test_agent_identity.py, Makefile (clear-agent-registry), agents/client-agent/tool_discovery.py (consumer)
depends-on: 005

## Purpose

The backend hosts the service-to-service agent registry and A2A gateway that replaced LiteLLM.
Agents register at `REGISTRY_URL` (default `http://backend:8000`) on startup; the client-agent
discovers them via `GET /v1/agents` and dispatches only through `POST /a2a/{agent_name}`.

## Requirements

- PLT-REQ-012-01: Every `/v1/agents` and `/a2a/{agent_name}` route MUST require
  `Authorization: Bearer <AGENT_SECRET>` (scheme case-insensitive, constant-time compare) and MUST
  answer 401 `Invalid or missing agent credentials` otherwise; the session cookie plays no part.
- PLT-REQ-012-02: With no `AGENT_SECRET` configured, every registry and gateway route MUST
  answer 503 (fail closed).
- PLT-REQ-012-03: `POST /v1/agents` MUST accept `{agent_name, agent_card_params, static_headers?}`
  and store it as one field of the Valkey hash `prometheus:agent-registry` keyed by `agent_name`,
  so every worker sees the same set and registrations survive a backend restart.
- PLT-REQ-012-04: `POST /v1/agents` MUST reject an empty `agent_name` or one containing `/` with
  422 and store nothing, because the name is a single path segment of every by-name route.
- PLT-REQ-012-05: A registration under an existing `agent_name` MUST overwrite that entry.
- PLT-REQ-012-06: Each stored entry MUST carry `registered_at`, the ISO 8601 UTC (`+00:00`) time
  of its latest write.
- PLT-REQ-012-07: `POST /v1/agents` and every `GET /v1/agents` row MUST return exactly
  `{agent_id, agent_name, agent_card_params}` with `agent_id` equal to `agent_name`; they MUST
  NOT return `static_headers`, `registered_at` or the SPIFFE binding.
- PLT-REQ-012-08: `GET /v1/agents` MUST return a bare JSON list sorted by `agent_name`, the shape
  the SDK's `AgentRegistryClient` and the client-agent's discovery read.
- PLT-REQ-012-09: A hash value that is not a JSON object, or whose `agent_card_params` is not
  an object, MUST still be returned by every registry read, keyed by its hash field with an empty
  `agent_card_params` and a logged warning, so one bad value cannot fail the whole read.
- PLT-REQ-012-10: `DELETE /v1/agents/{agent_id}` MUST remove the entry and return
  `{agent_id}`, and MUST answer 404 `Agent '<name>' is not registered` for an unknown name.
- PLT-REQ-012-11: `GET /a2a/{agent_name}` MUST return the stored `agent_card_params` verbatim,
  and 404 for an unregistered name.
- PLT-REQ-012-12: `POST /a2a/{agent_name}` MUST forward the body byte for byte to the card
  `url`, copying only `Content-Type`, `Accept` and `A2A-Version` and sending the agent's
  registered `static_headers` in place of the caller's credentials.
- PLT-REQ-012-13: The gateway MUST NOT rewrite A2A v1 calls (PascalCase methods such as
  `SendStreamingMessage`, ProtoJSON payloads, `A2A-Version: 1.0`) and MUST relay the agent's status.
- PLT-REQ-012-14: When the agent answers `text/event-stream` or NDJSON, the gateway MUST stream
  the body back chunk by chunk without buffering; any other answer MUST be relayed as JSON, or as
  raw bytes when it is not JSON. Hop-by-hop and recomputed headers (`content-length`,
  `transfer-encoding`, `connection`, `content-encoding`) MUST NOT be copied between legs.
- PLT-REQ-012-15: The gateway MUST answer 502 when the entry has no card `url` or the agent
  cannot be connected to, and 404 when the name is not registered (no upstream call is made).
- PLT-REQ-012-16: The gateway's upstream timeout MUST be 900 s, the client-agent's own dispatch
  timeout, so the gateway never gives up first.
- PLT-REQ-012-17: `AGENT_IDENTITY_SOURCE` (env, else `agent-identity-source` in `config.yml`,
  else `trusted-name`; blank counts as unset) MUST be `trusted-name` or `istio`; any other value
  MUST fail backend startup rather than fall back to the weaker mode.
- PLT-REQ-012-18: `require_agent_caller` MUST, under `trusted-name`, take the caller's name from
  `X-Agent-Name` (401 when missing or blank) and ignore any `x-forwarded-client-cert` header.
- PLT-REQ-012-19: Under `istio`, the caller's SPIFFE ID MUST come only from the last element of
  `x-forwarded-client-cert` (its `URI=spiffe://...` value, quoted or not); an unterminated quote,
  a non-`spiffe://` URI or a bare `spiffe://` MUST yield no identity.
- PLT-REQ-012-20: Under `istio`, `require_agent_caller` MUST resolve the name through the
  SPIFFE reverse index `prometheus:agent-registry:spiffe`, ignoring `X-Agent-Name`, and answer
  401 with no verified identity and 403 when no agent registered under that SPIFFE ID.
- PLT-REQ-012-21: Under `istio`, register and delete MUST require a verified SPIFFE ID (401
  `No verified workload identity on the request`), bind it to the stored entry, and answer 403
  `Agent '<name>' is registered by another workload` when a different workload holds the name.
- PLT-REQ-012-22: Under `istio`, one workload MUST hold one name: registering under a new name
  removes the entry it held under the old one and repoints the reverse index.
- PLT-REQ-012-23: Under `istio`, an unbound entry (written under `trusted-name`) MUST go to the
  first workload that registers it, and any workload MAY delete it.
- PLT-REQ-012-24: A `trusted-name` overwrite of a bound entry, and any delete of a bound entry,
  MUST drop the matching reverse-index field, so no SPIFFE ID resolves to a removed binding.
- PLT-REQ-012-25: The ownership check and the writes to both hashes MUST run in one
  `WATCH`/`MULTI` transaction, so concurrent claims of one name admit exactly one workload and a
  delete racing a takeover cannot both succeed.

## Behavior

- PLT-BEH-012-01: GIVEN the SDK's own `AgentRegistryClient.build_payload` output WHEN it is posted to `/v1/agents` THEN it is accepted and `GET /v1/agents` returns it with no `static_headers` value.
- PLT-BEH-012-02: GIVEN a registered agent with `static_headers {Authorization: Bearer agent-own-secret}` WHEN the client-agent posts a JSON-RPC call to `/a2a/<name>` with `A2A-Version: 1.0` THEN the agent receives the same body, `A2A-Version: 1.0` and its own bearer token, not the registry token.
- PLT-BEH-012-03: GIVEN an agent that answers `SendStreamingMessage` with an SSE body WHEN the call goes through the gateway THEN the caller receives `text/event-stream` with the identical bytes.
- PLT-BEH-012-04: GIVEN `istio` and `thermal-agent` registered by workload A WHEN workload B registers or deletes `thermal-agent` THEN both answer 403 and A can still re-register and delete it.
- PLT-BEH-012-05: GIVEN `istio` and workload A registered as `thermal-agent` WHEN A registers as `heat-agent` THEN `GET /v1/agents` lists only `heat-agent` and A resolves to `heat-agent`.

## Interfaces

- `POST /v1/agents` body `{agent_name: str, agent_card_params: object, static_headers?: {str: str}}`
  → `{agent_id, agent_name, agent_card_params}`; `GET /v1/agents` → list of the same;
  `DELETE /v1/agents/{agent_id}` → `{agent_id}`.
  `GET /a2a/{agent_name}` → stored card; `POST /a2a/{agent_name}` → the agent's response.
- Valkey hashes: `prometheus:agent-registry` (name → registration JSON + `registered_at`,
  `spiffe_id` under Istio); `prometheus:agent-registry:spiffe` (SPIFFE ID → name).
- `app.agent_store`: `REGISTRY_KEY`, `load_entry`, `load_all` (sorted by name; shared with 013).
- `app.agent_identity.require_agent_caller` → `AgentCaller(name, spiffe_id)`, from
  `X-Agent-Name` or `x-forwarded-client-cert`. Env: `AGENT_SECRET`, `AGENT_IDENTITY_SOURCE`.

## Constraints

- `make clear-agent-registry` deletes both hashes before every launch and restart target.
- The browser never calls these routes; its read view of the registry is spec 013. No LiteLLM:
  the wire shape matches LiteLLM's agent API only so the SDK is unchanged.
- `istio` mode is only sound with STRICT `PeerAuthentication` on the backend namespace, no direct
  path to the pod port, and one ServiceAccount per agent; the backend cannot enforce these.

## Out of scope / Non-goals

- Client-agent discovery and dispatch (spec 015); the chat relay `A2AClient.send` (spec 006);
  agent reachability (spec 013); per-agent delegation tokens (not built).

## Open questions

- Under `trusted-name`, any `AGENT_SECRET` holder can overwrite or delete any registration and
  pick the card `url` the gateway forwards to; the registry is the trust boundary.
- Naming drift: the SDK still logs "Registering with LiteLLM" and reads its registry token from
  `LITELLM_MASTER_KEY` (compose sets it to `${AGENT_SECRET}`).
- `require_agent_caller` has no production caller: no `/v1/interactions` route exists here yet.
- Partly tested: non-2xx status relay (PLT-REQ-012-13), non-JSON relay and dropped hop-by-hop
  headers (PLT-REQ-012-14), unbound-entry delete under `istio` (PLT-REQ-012-23).

No test yet: PLT-REQ-012-16.
