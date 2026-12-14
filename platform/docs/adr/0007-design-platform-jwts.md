# ADR-007 Platform JWT Architecture: Per-Agent Tokens and a Platform-Held Run Record

| | |
| --- | --- |
| **Number** | ADR-007 |
| **Status** | Proposed 2026-12-07. Not built. |
| **Approver** | Daniel Schwen |
| **Jira** | [PPLT-30](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-30). Unblocks [PPLT-31](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-31). Related: [PPLT-34](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-34), [PPLT-35](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-35), [PPLT-38](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-38), [PPLT-347](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-347), [PPLT-356](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-356) |
| **Amends** | [ADR-001][adr-001] §4.2.3, §4.3.1, §4.3.2, §4.3.3, §4.4 and §4.6 (proposed text in [section 14](#14-proposed-amendments-to-adr-001)) |
| **Resolves** | PPLT-34 CONFLICT-1 and CONFLICT-4, [ADR-005][adr-005] D-4, [Credential Plane](../design/credential-plane.md) "Decisions needed" row 1, [User Proof Chain](../design/user-proof-chain.md) D-6 |
| **Related** | [ADR-003 Agent-Scoped Credentials][adr-003], [ADR-004 Agent Registry and A2A Gateway][adr-004] (§7.3), [ADR-005 Agent Workload Identity (mTLS)][adr-005], [PPLT-34 Authorization draft][pplt-34], [Credential Plane for Agents](../design/credential-plane.md), [User Proof Chain](../design/user-proof-chain.md), [Hierarchical Orchestration](../design/hierarchical-orchestration.md), [Request-Scoped Agent Objects](../design/request-scoped-agent.md) |

This ADR defines every JWT that the Prometheus platform issues or accepts: who issues it, who holds it, who verifies it, what it contains, how long it lives, and how it is revoked. It also defines the signing keys and the validation rules that every verifier applies.

Readers: the developer who builds PPLT-31 (backend, SDK and client-agent), agent authors, and the owners of ADR-001 and PPLT-34 who need to accept the amendments.

## 1. Context

### 1.1 What the code does today

The backend mints one RS256 identity JWT per chat turn and that same string travels everywhere:

1. `POST /api/chat/messages` mints it ([`routers/chat.py`](../../backend/app/routers/chat.py), `identity.mint_for_user`) with `iss=prometheus-platform`, `aud=prometheus-agents`, `sub` = the username, and a TTL of `USER_IDENTITY_TTL` (default 7200 s). It has no `jti` and no `typ` ([`identity.py`](../../backend/app/identity.py)).
2. The backend puts it in the A2A `message.metadata.userToken` for the client-agent ([`a2a_client.py`](../../backend/app/a2a_client.py)), and, for upload staging, in a URL query parameter (`user_token`).
3. The client-agent copies the raw string into every specialist call ([`tool_discovery.py`](../../agents/client-agent/tool_discovery.py)).
4. Any specialist can forward it again with `identity_metadata()` ([`sdk/prometheus_api/agent/base.py`](../../../sdk/prometheus_api/agent/base.py)).
5. Agents present it back to the backend in `X-User-Token` ([`routers/interactions.py`](../../backend/app/routers/interactions.py), and the planned credential broker and agent-state API).

Every agent shares the one audience, so any agent that receives the token can replay it at any other agent and at the backend, as the user, for two hours. The token names no agent, so the backend cannot tell which agent is asking. Nothing can revoke it: logout revokes the session cookie (`revoked:sid:*`), not this token.

### 1.2 What the existing decisions say

[ADR-001][adr-001] (2026-06) defines a Workflow Scoped Token (WST): one signed JWT per workflow execution, up to 8 h, holding `sub`, `workflow_id`, `workflow_template`, `scope[]`, `classification_ceiling`, `exp` and `jti`. The orchestrator passes it unchanged to every child agent (§4.3.2), and the WST is "the only credential that travels through the agent chain" (§4.3.1). It also puts `prometheus.roles[]`, `prometheus.projects[]` and `prometheus.classification_ceiling` into every token (§4.2.3) and has the data layer filter on them (§4.4).

The later documents disagree with ADR-001 on four points:

- **Token per agent.** [ADR-003][adr-003] §2.4 and the User Authentication and Authorization page want just-in-time credentials per agent node. [PPLT-34][pplt-34] CONFLICT-1 proposes that the orchestrator keep the WST and give each agent a token cut from it. [ADR-005][adr-005] D-4 and [User Proof Chain](../design/user-proof-chain.md) §3.5 prefer the per-agent token. [ADR-004][adr-004] §7.3 already makes the client-agent a trusted platform component "because the orchestrator holds the WST".
- **Claims vs live checks.** PPLT-34 CONFLICT-4 keeps only coarse roles in the session token and checks EC/CUI eligibility and data ACLs live, because PPLT-34 §5.3 replaces a single classification ceiling with compartmented tags (`ec:<id>`, `cui:<category>`).
- **Depth.** ADR-001 and PPLT-34 CONFLICT-5 allow one level (only the orchestrator calls agents). [Hierarchical Orchestration](../design/hierarchical-orchestration.md) D-2 proposes sub-orchestrators up to depth 4.
- **Lifetimes.** PPLT-34 Q-9 asks for session, WST and credential lifetimes and for a way to handle 72 h runs that an 8 h non-renewable token cannot cover.

Max Nezdyur's comment on PPLT-30 asks for the token-model ruling before PPLT-31 builds the WST. This ADR gives it.

### 1.3 Principles applied

These are the rules from current practice (RFC 8693, RFC 9068, RFC 8705, the MCP authorization spec, and the NIST SP 800-207 policy decision model) that drive the decisions:

- A token is minted for one audience and is never passed through to another. Each hop gets a new token.
- A delegated token names both parties: `sub` is the user and `act` is the agent acting for them.
- Effective access is the agent's declared need ∩ the user's rights ∩ policy, decided at call time by the resource, never by the agent or the LLM.
- A short expiry is the revocation mechanism for a bearer JWT. Tokens that the platform mints live minutes, not hours (the agent token at most 15, the interim workload token 15; [section 10](#10-lifetimes)).
- Tokens carry facts. Decisions that depend on data which changes (membership, eligibility) are made from the current record at request time.
- Users are keyed by a stable identifier, never a username or email.

## 2. Decision

| # | Rule |
| --- | --- |
| J-1 | **Agents never receive the WST.** The WST becomes a **run record**: a row in admin-db that the backend owns and the client-agent refers to. Every agent, including the client-agent, receives an **agent token** minted for it alone. |
| J-2 | **An agent token has one agent audience.** `aud` names that agent's workload identity (the [ADR-005][adr-005] SPIFFE ID) plus the backend. A token for agent X is rejected by agent Y, and the backend accepts it only from agent X (J-12). |
| J-3 | **An agent token names the actor.** `act.sub` is the agent's SPIFFE ID. Earlier hops nest inside `act` for audit only and never grant anything. The backend and the credential broker require `act.sub` to equal the caller's workload identity (J-12), and the `agent` field of the issue request is dropped. |
| J-4 | **Claims only narrow.** An agent token's `scope` is the run's scope ∩ the services that the agent's card declares ∩ the parent token's scope. Its `bindings` and `tag_ceiling` are likewise subsets of the parent's. Nothing widens at any hop. A refresh copies every claim unchanged except `tag_ceiling`, which the PDP may narrow ([section 6](#6-the-exchange-route) step 7) but never widen. |
| J-5 | **Tokens carry run facts, not permissions.** Agent tokens carry `bindings` (the service instance and project that the user chose for the run) and `tag_ceiling` (the most-sensitive tags this node may touch). They never carry roles, project lists, IdP groups or tag eligibility. A policy decision point (PDP) decides from current platform records at every enforcement point ([section 9](#9-authorization-boundary)). |
| J-6 | **Delegation depth is policy, not token shape.** An agent whose card has the `prometheus:orchestrator` tag may exchange its own token for a child agent's token. The backend refuses past `MAX_ORCHESTRATION_DEPTH`, which is **1** until [Hierarchical Orchestration](../design/hierarchical-orchestration.md) is approved. ADR-001's `orchestrator_only: true` claim is dropped. |
| J-7 | **Agent tokens live 10 minutes** (`AGENT_TOKEN_TTL_SECONDS=600`). The hard maximum is `AGENT_TOKEN_MAX_SECONDS=900`, a constant in code: the backend refuses to start with a larger `AGENT_TOKEN_TTL_SECONDS`, and every verifier refuses a token whose `exp - iat` exceeds it ([section 7](#7-validation-rules)). A run lives on the server: `not_after` defaults to 8 h and is extended only by a fresh human approval. See [section 10](#10-lifetimes). |
| J-8 | **Approval authority comes only from a live session.** No token carries the right to approve. ADR-001's `human_approval_authorized` claim is dropped. An agent token may carry `approval_refs`, pointers to stored approval records that the backend verifies. |
| J-9 | **`sub` is the platform user ID** (`users.id`, a UUID). It is never the username, the email or the upstream IdP subject. |
| J-10 | **Revocation acts on the run record.** Revoking a run, a session or a user marks the run; the exchange route and the broker refuse from then on. One agent's tokens can be cut off alone by revoking its refresh lineage (`orig_jti`). Both are backend-side lookups; agents never fetch a revocation list, and tokens already issued expire within J-7's lifetime. |
| J-11 | **One validation helper with two profiles**, one for agent tokens and one for workload tokens ([section 7](#7-validation-rules)), and **one key-rotation procedure** ([section 8](#8-signing-keys-and-rotation)). |
| J-12 | **Every agent authenticates to the backend as itself.** Until ADR-005's mTLS is enforced (PPLT-353), each agent holds its own private key, provisioned at deploy, and uses it to get a short-lived **workload token** through `private_key_jwt` client authentication (RFC 7523, RFC 9700 §2.5). The shared `AGENT_SECRET` no longer authenticates any `/internal/` route ([section 6.1](#61-workload-identity-until-mtls)), except in development behind ADR-005 §2.5's migration flag ([section 16](#16-migration-and-code-gaps-input-for-pplt-31)). |
| J-13 | **A run's scope and bindings are fixed for its lifetime.** A change to what the user has linked, or to the bound project, applies to the next run. Revocations apply at once (J-10). |

## 3. Token inventory

| Token or record | Issuer | Holder | Audience | Format | Lifetime | Revocation | Verified by |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Upstream ID token | The user's IdP | Backend only, during the OIDC callback | The platform's OIDC client ID | IdP's choice | Discarded after login | — | `app/oidc.py` (`verify_id_token`) |
| Upstream access and refresh tokens | The user's IdP | Backend only; the refresh token is kept in Vault at `secret/data/idp/{sub}` for `idp_derived` services ([Credential Plane](../design/credential-plane.md)) | IdP-defined | Opaque or JWT | IdP-defined | Logout, unlink and offboarding revoke them upstream | The IdP; the broker uses them only to derive service credentials |
| Session cookie | Backend | Browser | Backend only | HS256 JWT (`sub`, `role`, `sid`, `exp`) | `BACKEND_TOKEN_TTL_SECONDS` | `revoked:sid:{sid}` in Valkey | Backend (`app/security.py`) |
| **Run record** (formerly the WST) | Backend | Backend; the client-agent knows its `workflow_id` | — (not a bearer token) | admin-db row | `not_after`, default 8 h, extended only by human approval | `status = revoked` | Backend, at every exchange and every broker issue |
| **Agent token** | Backend (`/internal/tokens/exchange`, and at turn start for the client-agent) | One agent | `[agent SPIFFE ID, backend SPIFFE ID]` | RS256 JWT, `typ: at+jwt` | 600 s default, 900 s maximum | Expiry, plus refusal of every exchange and broker call once the run is revoked | That agent (SDK), the backend's agent-facing routes, the broker |
| **Workload token** (interim, until PPLT-353). The agent's own identity, not the user's; unrelated to the WST | Backend (`/internal/workload-token`, against the agent's `private_key_jwt` assertion) | One workload | The backend SPIFFE ID | RS256 JWT, `typ: workload+jwt` | 15 min (`WORKLOAD_TOKEN_TTL_SECONDS`) | Revoking the workload's key refuses it within 5 s ([section 6.1](#61-workload-identity-until-mtls)) | Backend, on every `/internal/`, registry and gateway call ([section 6.1](#61-workload-identity-until-mtls)) |
| User's stored service secret (DeepLynx key and secret, provider API key, OAuth refresh token) | The user, in Connected accounts ([Credential Plane](../design/credential-plane.md)) | Vault only, at `secret/data/<resource>/{sub}` (LLM keys at `secret/data/llm/<provider>/{sub}`); never in any token or A2A message | — (not a token) | Vault KV v2 entry | Until unlink, rotation or offboarding | Unlink or offboarding deletes it | The broker reads it to derive the service credential |
| Service credential (DeepLynx JWT, SLURM token; or the stored secret itself where the auth mode can't derive one, such as a provider API key) | Broker, per [Credential Plane](../design/credential-plane.md) | The requesting agent, in memory, for one operation | The target service | Service-defined | Derived: 5–60 min. Served: the stored secret's own lifetime | Service-defined; the grant is revoked in admin-db | The target service |

Every lifetime in this table, with its setting and where it is enforced, is listed in [section 10](#10-lifetimes).

**Run record, agent token and workload token are three different things.** The run record is what ADR-001's WST became: the user's run, held only by the backend. The agent token says "this agent, acting for this user, in this run", and is minted per agent from the run record. The workload token says only "this caller is agent X". It names no user and no run, and it stands in for the mTLS certificate until PPLT-353. A call from an agent to the backend carries both: the workload token proves who is calling, and the agent token says on whose behalf.

**No token carries a user's service secret.** An agent shows its agent token to the broker. The broker checks it, reads the user's stored secret, and returns a credential for one operation (the last row). Following ADR-003 § 2.4, that is a short-lived credential derived from the secret whenever the auth mode can mint one (a DeepLynx JWT from a key and secret, an access token from an OAuth refresh token). When it can't, as for a static provider API key, the broker serves the stored secret itself, into the agent's memory for that one operation, and records `served: true` in the audit row ([Credential Plane](../design/credential-plane.md#derive-when-possible-serve-otherwise-adr-003--24)). Either way the value never enters a token, an A2A message, a log or Valkey.

The session cookie is the backend's own state token. It is HS256 because the backend is its only issuer and only verifier, and no other component ever sees it. This ADR doesn't change it, and nothing else may accept it.

The run record does not need to be a JWT. Nothing outside the platform holds it, so a signature adds nothing that the database row doesn't already give, and a row can be revoked and extended in place. The client-agent learns the `workflow_id` and receives its own agent token, never the record.

**Reserved claim names.** Two future designs add claims to the agent token, and this ADR reserves their names so nothing else uses them: `cnf` (`x5t#S256`, the agent certificate thumbprint, [ADR-005][adr-005] §2.6 and PPLT-356), and `user_proof`, `acr`, `amr` and `auth_time` ([User Proof Chain](../design/user-proof-chain.md) §4).

## 4. Payloads

### 4.1 The run record

Stored in admin-db (`workflow_runs`; the table is PPLT-31's to define). Shown as JSON.

```json
{
  "workflow_id": "wf_7d1e",
  "conversation_id": "conv_51ab",
  "sub": "7f3a9c2e-4b1d-4e8a-9c55-0d2f6a1b3e77",
  "idp": "inl-okta",
  "sid": "4e0b7c1a-93f2-4d61-8a0e-2b5f9c7d1e33",
  "status": "active",
  "created_at": 1791490000,
  "not_after": 1791518800,
  "scope": ["deeplynx", "slurm", "llm:anthropic"],
  "bindings": {
    "deeplynx": {"instance": "dlx-main", "org_id": "12", "project_id": "40"},
    "slurm": {"instance": "inl-hpc-sawtooth", "account": "prom-thermal"}
  },
  "tag_ceiling": ["sensitive", "ec:tool-a"],
  "approval_refs": ["apr_c41e09"]
}
```

| Field | Meaning |
| --- | --- |
| `workflow_id` | The run. Today one chat turn starts one run; an approved plan that continues across turns keeps its run. |
| `sub` | The platform user ID (J-9). |
| `idp` | The IdP the user logged in through for this session. The PDP uses it to apply that IdP's freshness rule ([section 9.3](#93-idp-mapping-and-freshness)). |
| `sid` | The session that started the run, so that logout revokes that session's runs ([section 5.2](#52-sub-orchestrators-long-calls-and-revocation)). Not copied into any token. |
| `status`, `not_after` | `active` or `revoked`, and the latest time any agent token for this run may expire. |
| `scope` | The scope items this run may use, in the format of [section 4.3](#43-scope-format): the user's linked resources at creation, without revoked ones ([Credential Plane](../design/credential-plane.md) WST `scope`). Fixed for the run's lifetime (J-13). |
| `bindings` | The service instance and project per resource, chosen by the user for this conversation or taken from the default saved with the linked account ([ADR-003][adr-003] §2.5). |
| `tag_ceiling` | The tags this run is cleared for: the tags the user was eligible for at creation that the run's context needs. |
| `approval_refs` | IDs (content hashes) of the human approvals that apply to this run. |

### 4.2 The agent token

Minted by the client-agent's exchange for one dispatch to `artifact-debug-agent`:

```json
{"alg": "RS256", "typ": "at+jwt", "kid": "NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs"}
```

```json
{
  "iss": "prometheus-platform",
  "sub": "7f3a9c2e-4b1d-4e8a-9c55-0d2f6a1b3e77",
  "aud": ["spiffe://prometheus/agent/artifact-debug-agent", "spiffe://prometheus/backend"],
  "client_id": "spiffe://prometheus/orchestrator/client-agent",
  "iat": 1791490120,
  "exp": 1791490720,
  "jti": "at_5b2f81d0c9e74a1f",
  "orig_jti": "at_5b2f81d0c9e74a1f",
  "act": {
    "sub": "spiffe://prometheus/agent/artifact-debug-agent",
    "act": {"sub": "spiffe://prometheus/orchestrator/client-agent"}
  },
  "scope": "deeplynx/read_artifact deeplynx/write_artifact",
  "workflow_id": "wf_7d1e",
  "conversation_id": "conv_51ab",
  "depth": 1,
  "bindings": {"deeplynx": {"instance": "dlx-main", "org_id": "12", "project_id": "40"}},
  "tag_ceiling": ["sensitive"]
}
```

| Claim | Required | Meaning | Checked by |
| --- | --- | --- | --- |
| `typ` (header) | Yes | `at+jwt` (RFC 9068), so an agent token can't be mistaken for any other JWT | Every verifier |
| `kid` (header) | Yes | RFC 7638 thumbprint of the signing key ([section 8](#8-signing-keys-and-rotation)) | Every verifier, to pick the key from the configured JWKS |
| `iss` | Yes | `prometheus-platform` (`USER_IDENTITY_ISS`) | Every verifier, exact match |
| `sub` | Yes | The platform user ID | Every verifier; the backend checks conversation ownership against it |
| `aud` | Yes | The holder agent's SPIFFE ID and the backend's | Each verifier requires its own ID in the list |
| `client_id` | Yes | The component that requested this token (RFC 9068): the parent orchestrator | Audit |
| `iat`, `exp` | Yes | Issue and expiry; `exp - iat` ≤ `AGENT_TOKEN_MAX_SECONDS` (900, J-7) | Every verifier ([section 7](#7-validation-rules)); the backend also refuses to start with `AGENT_TOKEN_TTL_SECONDS` above it |
| `jti` | Yes | Unique per token | Audit, and every broker issue row |
| `orig_jti` | Yes | The `jti` of the token first minted for this dispatch; equal to `jti` until the first refresh | The backend and the broker refuse a revoked lineage ([section 5.2](#52-sub-orchestrators-long-calls-and-revocation)) |
| `act` | Yes | `act.sub` is the holder agent. Nested `act` lists earlier hops, for audit only | The backend and the broker require it to equal the caller's workload identity ([section 6.1](#61-workload-identity-until-mtls)) |
| `scope` | Yes | Space-delimited (RFC 9068), each item fully expanded to `<service>/<action>` ([section 4.3](#43-scope-format)) | The broker, which also checks the agent card and `allowed_scopes` ([Credential Plane](../design/credential-plane.md) "Agent flow") |
| `workflow_id` | Yes | The run | The backend and the broker look up the run record and refuse when it isn't `active` |
| `conversation_id` | Yes | The conversation of the run | The backend's agent-facing routes (interactions, agent state) |
| `depth` | Yes | 0 for the client-agent's own token, +1 per exchange | The exchange route, on a dispatch: when `depth` + 1 would exceed `MAX_ORCHESTRATION_DEPTH`, it refuses with 403 `depth_exceeded` ([section 6](#6-the-exchange-route) step 4) and mints nothing. A token at the maximum depth stays valid for its holder's own work and refreshes, but can't dispatch further |
| `bindings` | When the scope names a bindable service | Only the bindings of services in this token's `scope` | The broker refuses another value (`scope_not_bound`) |
| `tag_ceiling` | Yes | The parent's `tag_ceiling` ∩ the card's `accepts_tags`; the dispatch is refused unless it covers the call's context tags ([section 6](#6-the-exchange-route) step 6). Restrict-only. An empty list allows only `public` content | The PDP, at every read and model call ([section 9.2](#92-what-bindings-and-tag_ceiling-mean)) |
| `approval_refs` | Only for a dispatch to a gated skill | The approvals that release this call | The backend and the broker, against the stored approval record (J-8) |
| `call` | With `approval_refs` | `{"skill", "call_id", "params_hash"}` of the approved call | The A2A gateway refuses a forwarded call that doesn't match ([section 6](#6-the-exchange-route) step 8) |

**Why the audience includes the backend.** With the backend in `aud`, one token lets the agent call its own platform APIs: the credential broker, interactions and agent state. Another agent can't use it at either end: not at an agent, because its ID isn't in `aud`, and not at the backend, because the backend requires the caller's workload identity to equal `act.sub` (J-12). A second token with only the backend audience was considered and not chosen: it doubles the minting and adds no protection that the workload-identity check doesn't already give.

The example shows the reduction at work: the run is cleared for `ec:tool-a` and binds SLURM, but this agent's card declares only DeepLynx and doesn't accept `ec:tool-a`, so neither reaches its token.

### 4.3 Scope format

The run record, the agent card and the agent token all use one vocabulary, and the backend expands every value to full items before it compares them.

- A **scope item** is `<service>/<action>`, for example `deeplynx/read_artifact`. `<service>` is the resource name of a row in the `service_types` table (it may contain `:`, as in `llm:anthropic`), and `<action>` is one of that row's `allowed_scopes` actions. `service_types` is the admin-db resource registry defined in [Credential Plane](../design/credential-plane.md#current-resources) and built by PPLT-31: one row per service type, with `allowed_scopes` set by a platform administrator. A service type whose `allowed_scopes` lists no actions (an `llm:*` key) has the implied single action `use`, so its only item is `<service>/use`. The admin never lists `use`, and an agent card asks for it by declaring the service without actions. There is no `*` action: "every action" is written as a bare service name, which only the run record may use and which is expanded when the run is created.
- A **bare service name** (`deeplynx`) is shorthand for every action in that service type's `allowed_scopes`. The run record uses it, because a run is bounded by what the user linked, not by any one agent's needs.
- The **agent card** contributes the actions its `services` entries declare (`services[].scopes[].actions`, [Credential Plane](../design/credential-plane.md) "Agent flow"), each prefixed with the entry's `service_type`.
- The **agent token** always holds expanded items, never bare names, so a verifier never needs the registry to read it.

The dispatch scope of [section 6](#6-the-exchange-route) step 6 is computed as `expand(run.scope) ∩ expand(card) ∩ subject.scope ∩ allowed_scopes`, as sets of items. The card's scope resources and selectors (for example a `project` resource with `${binding.deeplynx.project_id}`) stay in `bindings` and in the broker's issue request; they aren't part of a scope item.

## 5. Flows

### 5.1 Turn start, dispatch and a credential request

```mermaid
sequenceDiagram
  participant UI as Browser
  participant BE as Backend
  participant CA as client-agent
  participant SA as specialist agent
  UI->>BE: POST /api/chat/messages (session cookie)
  Note over BE: PDP: may this user start a run here?<br/>create run record, audit wst_issued
  BE->>CA: A2A message (workflow_id, agent token: aud = client-agent, depth 0)
  Note over CA: the LLM picks a tool call (it sees no token)
  CA->>BE: POST /internal/tokens/exchange (workload token, own agent token, audience = specialist, skill)
  Note over BE: caller = act.sub? run active? may delegate? depth?<br/>scope = run ∩ card ∩ parent, then PDP check
  BE-->>CA: agent token (aud = specialist, act = specialist, 10 min)
  CA->>BE: POST /a2a/{specialist} (workload token, agent token in message.metadata)
  BE->>SA: forward
  Note over SA: SDK verifies: aud contains self, typ, iss, exp, act.sub = self
  SA->>BE: POST /internal/credentials/issue (workload token, X-Agent-Token)
  Note over BE: caller = act.sub? run active? item in scope?<br/>card, allowed_scopes, binding, grant
  BE-->>SA: short-lived service credential
```

The model only proposes the next call. It never sees a token and can't act on its own: the client-agent's code carries out the call through the exchange route and the gateway, and every check happens there ([section 1.3](#13-principles-applied)). The model call itself is the client-agent's own request to its provider. It uses the platform's key for the `LLM_CONFIG_PROFILE` provider, or the user's `llm:<provider>` key when the broker issues one ([Credential Plane](../design/credential-plane.md#inference-keys)), and needs no agent token. That Credential Plane section still describes the broker returning a LiteLLM virtual key; the LiteLLM proxy has since been removed, so the broker serves the user's stored provider key, in memory for one call ([section 3](#3-token-inventory)), until that section is updated.

The agent token travels in A2A `message.metadata` under a new key (`agentToken`). For one release the SDK reads `userToken` too, so agents built on the previous base image keep working while the exchange rolls out ([section 16](#16-migration-and-code-gaps-input-for-pplt-31)).

### 5.2 Sub-orchestrators, long calls and revocation

- **Sub-orchestrator.** An agent whose card is tagged `prometheus:orchestrator` calls the exchange route with its own token as the subject. The child token gets `depth` + 1, an `act` with the parent nested inside it, and a scope no wider than the parent's. The backend refuses with `depth_exceeded` past `MAX_ORCHESTRATION_DEPTH`. A specialist without the tag gets `not_an_orchestrator`.
- **Refresh.** A holder may exchange its own unexpired token for a fresh one with the same audience and scope (`audience` = itself). That is how the client-agent stays valid through a long turn, and how the SDK keeps a specialist valid through a long tool call: it refreshes when less than a third of the lifetime is left. Every refresh is a PDP check point (PPLT-34 §8.4): a revoked run or a lost `agent.invoke` stops the refresh, and a tag the user is no longer eligible for is dropped from the refreshed token's `tag_ceiling` (step 7), which stops the refresh only if the call in progress needs that tag. An expired token can't be refreshed. The orchestrator re-dispatches instead. Only the holder can refresh: the exchange route requires the caller's workload identity to equal `act.sub` (step 1), so a token copied out of a log or taken by another agent can't be renewed and dies within its lifetime.
- **Refresh lineage.** A refreshed token keeps the `jti` of the token first issued at that dispatch in an `orig_jti` claim. The backend refuses a refresh once that lineage is older than the run's `not_after` or has been revoked. That gives a revocation narrower than the whole run: an admin, or the PDP on a failed check, can revoke one agent's lineage (`orig_jti`) and leave the rest of the run running. The list of revoked lineages lives only in admin-db and is read only by the backend, so no agent has to fetch a revocation list.
- **Revocation.** These events set `status` to `revoked` on these runs:

  | Event | Runs revoked |
  | --- | --- |
  | Logout | The active runs started from that session (`sid`). A run that the user approved to continue in the background ([User Proof Chain](../design/user-proof-chain.md) §3.6) keeps running |
  | Sign out everywhere (the user or an admin) | Every active run of that `sub` |
  | Offboarding, or the IdP disabling the user | Every active run of that `sub` |
  | Unlink of a service | Every active run of that `sub` whose `scope` includes the service |
  | Rejected approval (ADR-001 §4.6) | The run the approval belonged to |
  | Admin action | The runs the admin selects |

  This needs the run record to store the `sid` that started it. From that moment the exchange route and the broker refuse every token for the run, because both look up the run record on every call. Tokens already issued can still reach an agent's own skill code until they expire (at most `AGENT_TOKEN_MAX_SECONDS`, [section 10](#10-lifetimes)), but they can no longer get a credential, a refreshed token or a child token.

## 6. The exchange route

`POST /internal/tokens/exchange` is an agent route, like `/internal/credentials/issue`. nginx and the Vite proxy never forward `/internal/` from a browser. The request follows the RFC 8693 shape, as JSON:

```json
{
  "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
  "subject_token": "<the caller's own agent token>",
  "subject_token_type": "urn:ietf:params:oauth:token-type:access_token",
  "requested_token_type": "urn:ietf:params:oauth:token-type:access_token",
  "audience": "spiffe://prometheus/agent/artifact-debug-agent",
  "skill": "upload_mesh",
  "call_id": "c5",
  "params_hash": "sha256:4be1..."
}
```

```json
{
  "access_token": "<agent token>",
  "issued_token_type": "urn:ietf:params:oauth:token-type:access_token",
  "token_type": "Bearer",
  "expires_in": 600,
  "scope": "deeplynx/read_artifact deeplynx/write_artifact"
}
```

The request is a **refresh** when `audience` equals the subject token's `act.sub`, and a **dispatch** otherwise. `skill`, `call_id` and `params_hash` are required for a dispatch and ignored for a refresh. The backend checks, in order, and the first failure decides:

1. The caller presents a valid workload identity ([section 6.1](#61-workload-identity-until-mtls) today, the mTLS certificate after PPLT-353), and that identity equals the subject token's `act.sub`. Else 401 `invalid_client`.
2. The subject token passes [section 7](#7-validation-rules) with the backend as the audience. Else 401 `invalid_token`.
3. The run named by `workflow_id` is `active` and now + the new lifetime ≤ `not_after` (the lifetime is cut to fit; if less than 60 s would remain, the request fails). Else 403 `run_inactive`.
4. Dispatch only: the subject is an orchestrator, meaning the client-agent (`spiffe://prometheus/orchestrator/client-agent`) or an agent whose registered card carries the `prometheus:orchestrator` tag, else 403 `not_an_orchestrator`; and `depth` + 1 ≤ `MAX_ORCHESTRATION_DEPTH`, else 403 `depth_exceeded`.
5. Dispatch only: the target agent is registered, else 404 `unknown_agent`; and its card declares `skill`, else 404 `unknown_skill`.
6. The new token's claims are computed, each no wider than the subject's. For a refresh they are copied from the subject unchanged, except that step 7 may narrow `tag_ceiling`. For a dispatch: `scope` = `expand(run.scope) ∩ expand(card) ∩ subject.scope ∩ allowed_scopes`, as defined in [section 4.3](#43-scope-format); `bindings` = the subject's bindings for the services left in `scope`; `tag_ceiling` = the subject's `tag_ceiling` ∩ the target card's `accepts_tags`. The backend then works out the call's **context tags** itself, never from the request: the conversation's current tag set plus the tags of every artifact the call's parameters reference. If any context tag is outside the new `tag_ceiling`, the dispatch is refused with 403 `tags_not_accepted` (PPLT-34 §8.2: the agent's `accepts_tags` must cover the context); it is never narrowed silently. An empty scope is allowed (an agent that needs no services still gets an identity token). The bookkeeping claims are set as follows. A dispatch gets a new `jti`, `orig_jti` equal to that new `jti`, `act` = `{"sub": <target SPIFFE ID>, "act": <the subject's act>}`, `depth` = the subject's `depth` + 1, `client_id` = the subject's `act.sub`, and `call` and `approval_refs` from step 8. A refresh gets a new `jti` and keeps the subject's `orig_jti`, `act`, `depth`, `client_id`, `call` and `approval_refs`. Both copy `iss`, `sub`, `workflow_id` and `conversation_id` from the subject, set `iat` to now, and set `exp` per step 3.
7. The PDP allows `agent.invoke` for this user, agent and project (PPLT-34 §8.2 Plane 1), else 403 `forbidden`, with the rule that decided. The PDP then removes from the new `tag_ceiling` every tag the user is no longer eligible for (Plane 2). If that leaves a context tag of this call uncovered, the dispatch is refused with 403 `tags_not_accepted`; otherwise it goes ahead with the smaller ceiling, so losing one tag blocks only the work that needs it. Both checks run for refreshes too, which is what makes a refresh a check point: a refresh can shrink the ceiling but never grow it.
8. Dispatch only: if the skill requires approval, an approval in the run's `approval_refs` must match the skill and `params_hash`, else 403 `approval_required`. On a match, the token gets that approval's ID in `approval_refs` and a `call` claim (`{"skill", "call_id", "params_hash"}`). `params_hash` is `sha256:` followed by the lowercase hex SHA-256 of the call's parameters serialized with the JSON Canonicalization Scheme (RFC 8785), so the client-agent, the approval record and the gateway hash the same bytes. One SDK helper (`prometheus_api.canonical_params_hash`) computes it for all three. The A2A gateway (`POST /a2a/{agent_name}`) recomputes the hash of the forwarded call's parameters and refuses a call that differs from the token's `call`, so an approved token can't carry a different call.
9. The backend mints the token and writes an audit row (`token_exchanged`: `jti`, `sub`, `act` chain, `workflow_id`, audience, scope hash, depth, refresh or dispatch).

At turn start, the backend mints the client-agent's own token directly (`depth` 0, `act.sub` = the client-agent, the run's full scope, bindings and ceiling). No exchange is needed, because the backend is the issuer.

`depth` counts exchanges away from the client-agent, so `MAX_ORCHESTRATION_DEPTH=1` means the client-agent may dispatch and nobody else may. This differs from the `MAX_ORCHESTRATION_DEPTH` of [Hierarchical Orchestration](../design/hierarchical-orchestration.md) §5.2, which counts the call chain (`len(call_chain) + 1`). When that design is approved, the two settings should become one, with this ADR's meaning.

**The number of dispatches is not limited by this design.** `depth` bounds how deeply orchestrators nest, not how many calls a run makes: the client-agent may dispatch any number of times, to any agents, in any order, and each dispatch is one exchange at depth 1. How many steps a turn may take is the orchestrator's own limit (today the client-agent's `MAX_LLM_TURNS`). Each exchange writes a `token_exchanged` audit row (step 9), so a run's calls can always be counted and traced afterwards.

### 6.1 Workload identity until mTLS

This is the interim for [ADR-005][adr-005] §2.5. It follows the OAuth client-credentials pattern (RFC 6749 §4.4) with `private_key_jwt` client authentication (RFC 7523 §2.2, OIDC Core §9), the asymmetric method that RFC 9700 §2.5 recommends, and it issues a token shaped like a SPIFFE JWT-SVID, so it can be retired when mTLS is enforced without changing the routes.

**Provisioning.** The deploy step that discovers agents (`make generate` in compose, the manifests in Kubernetes) creates one ES256 keypair per workload (each agent, the client-agent, each viewer service). The private key goes only into that workload's secret volume (`/run/secrets/workload-key.pem`, never the image and never `.env`). The public keys go into a file mounted into the backend (`workload_keys.json`, keyed by SPIFFE ID, with `kid`, `created_at` and an optional `revoked_at`). The operator installs that file, so no workload can register its own key; this is what ADR-005 §4 requires of any key-based scheme.

**Getting a workload token.** The SDK signs a client assertion and sends it to `POST /internal/workload-token` (`grant_type=client_credentials`, `client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer`):

```json
{"alg": "ES256", "typ": "JWT", "kid": "<RFC 7638 thumbprint of the agent key>"}
```

```json
{"iss": "spiffe://prometheus/agent/artifact-debug-agent", "sub": "spiffe://prometheus/agent/artifact-debug-agent",
 "aud": "https://backend/internal/workload-token", "jti": "ca_91d2e4", "iat": 1791490000, "exp": 1791490120}
```

The backend accepts the assertion when it is signed by the key installed for `sub` (and not revoked), `iss` equals `sub`, `aud` is this route, `exp - iat` ≤ `CLIENT_ASSERTION_MAX_SECONDS` (300 s, a code constant; this caps only the assertion, not the agent token or the workload token), and its `jti` hasn't been seen before within that window (a Valkey `SET NX` with the assertion's remaining lifetime). It returns a **workload token**: RS256, `typ: workload+jwt`, `iss` = `prometheus-platform`, `sub` = the SPIFFE ID, `aud` = the backend's SPIFFE ID, `exp` = `iat` + `WORKLOAD_TOKEN_TTL_SECONDS` (900 s, [section 10](#10-lifetimes)), `jti`. The SDK renews it when less than a third of its lifetime is left.

**Using it.** Every `/internal/` route, the agent registry (`/v1/agents`) and the A2A gateway take the workload token as `Authorization: Bearer`. The backend verifies it like the agent token (pinned RS256, `typ: workload+jwt`, `iss`, `aud`, `exp`), also refuses it when the key of its `sub` has `revoked_at` set (an in-memory lookup in the key file, on every request), and uses its `sub` as the caller identity. Registration accepts only the caller's own name, which closes ADR-005 §1's registration takeover.

The agent token travels separately, and each route has exactly one place for it:

| Route | Workload token | Agent token |
| --- | --- | --- |
| `POST /internal/tokens/exchange` | `Authorization: Bearer` | The body's `subject_token` (the caller's own agent token) |
| `POST /a2a/{agent_name}` (gateway) | `Authorization: Bearer` | `message.metadata.agentToken`, the token minted for the target agent |
| `POST /internal/credentials/issue` and every other `/internal/` or agent-facing backend route (interactions, agent state) | `Authorization: Bearer` | `X-Agent-Token` |
| `POST /internal/workload-token` | None (it takes the client assertion) | None |
| `/v1/agents` (registry) | `Authorization: Bearer` | None |

A route that finds the agent token anywhere else ignores it and refuses the call as if it were missing.

**Keeping the key file current.** The backend does not read the key file once at start, the way `Settings` is read today. It holds the keys in a `WorkloadKeyStore`: an immutable map of the parsed file that both the workload-token route and every workload-token check read. On the request path, at most every 5 s, the store compares the file's modification time and content hash with the copy it holds and, on a change, parses the new file and swaps the whole map in one assignment, so a request sees either the old keys or the new ones, never a mix. A content check is used instead of a file-system watcher because Kubernetes updates mounted Secrets by swapping a symlink, which watchers often miss. If the file is missing or doesn't parse, the store holds no keys and every workload token is refused (it never keeps trusting the last keys it had), and the backend logs the error.

**Revocation and rotation.** Setting `revoked_at` on a key takes effect within the store's 5 s check: from then on, new assertions and every workload token of that workload are refused. A workload that can't present a workload token can't reach the exchange route, the broker, the gateway or any other backend route, so its agent tokens become useless at the backend at the same moment; they don't need to be revoked separately, and they expire within their lifetime. Rotation installs the new public key, restarts the workload with the new private key, then revokes the old key.

**When mTLS lands.** PPLT-353 makes the certificate the caller identity. `/internal/workload-token` and the key file are then removed, and the check "caller identity = `act.sub`" stays as written.

**What it doesn't give.** The workload token and the agent token are still bearer tokens. A workload whose container is compromised can use and refresh its own tokens until its lineage or key is revoked. Only sender-constrained tokens close that (`cnf.x5t#S256`, RFC 8705, PPLT-356).

## 7. Validation rules

Every verifier applies this profile: the SDK agent verifier (`prometheus_api.agent.identity`), the backend's agent-facing routes (the successor of `identity.verify_user_token`) and the broker. Anything that fails gets 401.

| Check | Rule |
| --- | --- |
| Algorithm | The allow-list is `RS256`, pinned in code. The header's `alg` is never trusted. |
| Key | Chosen by `kid` from the configured `JWKS_URL` (or the configured public key). The verifier never follows `jku`, `x5u` or an embedded `jwk` header. |
| `typ` | Must be `at+jwt`. |
| `iss` | Exact match to `USER_IDENTITY_ISS`. |
| `aud` | Must contain the verifier's own SPIFFE ID. An agent derives its ID from its registry name: `spiffe://prometheus/agent/<agent_name>`. |
| `exp`, `iat` | Both required. Leeway at most 60 s. `exp - iat` ≤ `AGENT_TOKEN_MAX_SECONDS` (900 s, [section 10](#10-lifetimes)), so a token minted with a wrong lifetime is refused even if the backend's configuration check were bypassed. |
| Required claims | `sub`, `jti`, `orig_jti`, `act.sub`, `workflow_id`, `conversation_id`, `depth`, `tag_ceiling`. `scope` and `tag_ceiling` must be present and may be empty. `bindings` is required when `scope` names a bindable service, and `call` when `approval_refs` is present. |
| Actor | An agent requires `act.sub` = its own ID. The backend and the broker require `act.sub` = the caller's workload identity ([section 6.1](#61-workload-identity-until-mtls)). Nested `act` entries are never used for a decision. |
| Run | The backend and the broker also require the run record to be `active` and the token's `orig_jti` not to be revoked. Agents don't check either; they have no access to them. |

Logs carry `jti`, `sub`, `act.sub` and `workflow_id`, never the token.

The interim workload token ([section 6.1](#61-workload-identity-until-mtls)) has its own profile, applied by the backend only:

| Check | Workload token rule |
| --- | --- |
| Algorithm, key | As for the agent token: `RS256` pinned, `kid` from the backend's own JWKS |
| `typ` | Must be `workload+jwt` |
| `iss`, `aud` | `iss` = `USER_IDENTITY_ISS`; `aud` contains the backend's SPIFFE ID |
| `exp`, `iat` | Both required, leeway at most 60 s, `exp - iat` ≤ `WORKLOAD_TOKEN_TTL_SECONDS` (900 s, a code constant, [section 10](#10-lifetimes)). Separate from the agent token's `AGENT_TOKEN_MAX_SECONDS` |
| Required claims | `sub` (a SPIFFE ID), `jti` |
| Key | The key of `sub` is present in the `WorkloadKeyStore` and has no `revoked_at` |

Several of these checks are not options of any JWT library and need code after decoding: `typ`, the lifetime bound, the actor match, the key-store lookup, and the run and lineage lookups. Both profiles go through one shared helper, `prometheus_api.agent.identity.verify_platform_token(token, *, profile, expected_audience)`, where `profile` is `agent` or `workload` and selects the expected `typ` and the claim set; it runs the library decode, then the profile's checks. The backend adds the run, lineage, caller and key-store checks on top. Because both profiles share the decode, the algorithm pin and the leeway, a fix to either lands in both. A verifier in another language ports that helper's tests along with its logic.

Library settings that this profile depends on:

- PyJWT: pass `algorithms=["RS256"]`, `issuer`, `audience` and `options={"require": [...]}`, and check `typ` from `get_unverified_header` before decoding. Use `PyJWKClient(jwks_url, lifespan=300)` and leave `cache_keys` at its default `False`. With `cache_keys=True`, a key removed from the JWKS after a compromise stays trusted until the process restarts.
- A verifier in any other language or library sets the allowed algorithms and the expected `typ` explicitly, because many libraries accept any of either by default, and keeps `sub` and `act` under their own names (turning off any claim renaming the library does). It ports the tests of `verify_platform_token` with its logic.

## 8. Signing keys and rotation

| Topic | Rule |
| --- | --- |
| Signing algorithm | The platform signs with RS256. This is the same algorithm that every verifier pins in code ([section 7](#7-validation-rules)), so the header's `alg` never chooses it. Moving to ES256 is a code change: first add ES256 to every verifier's pinned list, then switch the signer. HS256 is never used across a component boundary. |
| `kid` | The full RFC 7638 JWK thumbprint (base64url SHA-256 of the canonical public JWK). This replaces today's first 16 hex characters of SHA-256 over `n`. |
| Storage | Unchanged: the admin-db `signing_keys` table, private key encrypted, one active key ([`signing_keys.py`](../../backend/app/signing_keys.py)), or the `USER_IDENTITY_PRIVATE_KEY` static key. |
| JWKS | `GET /.well-known/jwks.json` on the backend ([`routers/jwks.py`](../../backend/app/routers/jwks.py)). Verifiers cache it for at most 300 s and refetch once on an unknown `kid` (rate-limited). |
| Rotation | 1. Publish the new key, inactive. 2. Wait out the verifier JWKS cache (300 s). 3. Activate it. 4. Keep the retired public key in the JWKS for the longer of `AGENT_TOKEN_MAX_SECONDS` and `WORKLOAD_TOKEN_TTL_SECONDS`, plus leeway (today 900 s + 60 s), because both token types are signed with these keys. 5. Remove it from the JWKS. Today retired keys stay in the JWKS until an admin deletes them; step 5 makes the removal automatic. |
| Emergency | Remove the compromised key from the JWKS at once and activate a new one. Tokens signed with the old key fail within one JWKS cache period. Revoke the active runs if the compromise window matters. |

The retention window uses the agent-token and workload-token lifetimes, not the session or run lifetime, because nothing verifies a run record or a session cookie with these keys.

## 9. Authorization boundary

### 9.1 Decision point and enforcement points

The **policy decision point (PDP)** is the one function that answers "may principal P do action A on resource R, in context C?" and returns allow or deny with the rule that decided. The **policy enforcement points (PEPs)** are the places that receive a request, ask the PDP and enforce the answer: the backend's API routes, the exchange route, the credential broker, the artifact and RAG read paths, model calls and message publication (PPLT-34 §5.1). This split comes from XACML and NIST SP 800-207.

In Prometheus the PDP is a backend module (for example `app/authz/`) that every PEP calls. It can later move to a policy engine such as OPA or Cedar without changing the PEPs. Agents are never PDPs: they receive the outcome of decisions (a narrowed token, a credential, or a refusal) and never a list of roles or groups to decide with (PPLT-34 §6).

### 9.2 What `bindings` and `tag_ceiling` mean

- **`bindings` is a fact about the run, not a permission.** It records that the user chose DeepLynx `dlx-main`, project 40, for this conversation. Every DeepLynx call is still checked against the DeepLynx ACL (PPLT-34 Plane 3). The binding only stops an agent from switching to another project: the broker refuses any other value (`scope_not_bound`).
- **`tag_ceiling` only restricts.** Content tagged outside the ceiling is refused without a lookup. Content inside the ceiling still needs the user's current eligibility for each of its tags, checked by the PDP at the read, because the user may have lost a tag since the token was minted. The ceiling can never grant access. A token without `tag_ceiling` fails validation ([section 7](#7-validation-rules)), and no component treats a missing or unreadable ceiling as unrestricted.
- **Never in any token:** project memberships, tag eligibility, IdP groups, platform roles. Coarse platform roles stay in the session cookie, where the backend already reads them.

### 9.3 IdP mapping and freshness

Users can log in through several IdPs per installation (PPLT-34 §5.4). At login, and through whatever sync the IdP supports, the backend maps that IdP's groups and attributes to platform roles and tag eligibility, using per-IdP mappings (PPLT-34 §5.4, §9.2; PPLT-38). The mapping result is stored as platform records with the IdP that asserted it and the time of the last assertion. The PDP decides from those records at request time; it does not call the IdP on every request.

The rule this ADR sets: **each IdP profile declares how its records stay fresh** (SCIM push, a periodic re-check with the stored upstream refresh token, or login only) **and a maximum eligibility age. When a record is older than that age, the PDP denies the access it would have granted**, and the user has to log in again (PPLT-34 P7, deny when a check can't be made). Which mechanism each IdP uses, and the age values, are for PPLT-34 Q-9 and PPLT-38 to decide.

Short token lifetimes and live decisions work together: a user whom the IdP removes from `ec-tool-a-users` loses access at the next PDP check after the platform's record updates. With ADR-001's design, the change would only take effect when the token expired, however fast the IdP pushed it.

## 10. Lifetimes

| Item | Value | Configuration | Notes |
| --- | --- | --- | --- |
| Agent token | 600 s default, 900 s maximum | `AGENT_TOKEN_TTL_SECONDS`, capped by the code constant `AGENT_TOKEN_MAX_SECONDS=900`: the backend refuses to start with a larger value, and every verifier refuses a token with `exp - iat` above it ([section 7](#7-validation-rules)) | Refreshed by the holder before expiry ([section 5.2](#52-sub-orchestrators-long-calls-and-revocation)), cut to fit the run's `not_after` |
| Run record | `not_after` = start + 8 h | `RUN_MAX_SECONDS=28800` | Extended only by a fresh human approval, which sets a new `not_after`. That is how a 72 h run continues (ADR-001 §4.8 item 1): the user re-approves at an interval, and no token lives longer |
| Workload token (interim) | 900 s | Code constant `WORKLOAD_TOKEN_TTL_SECONDS` | Renewed by the SDK when less than a third is left ([section 6.1](#61-workload-identity-until-mtls)); removed with PPLT-353 |
| Client assertion (`private_key_jwt`) | At most 300 s | Code constant `CLIENT_ASSERTION_MAX_SECONDS` | Sets how long the backend remembers each assertion's `jti` for replay detection ([section 6.1](#61-workload-identity-until-mtls)) |
| Session cookie | Unchanged | `BACKEND_TOKEN_TTL_SECONDS` | Revocable server-side |
| Service credentials | 5–60 min | Per service type ([Credential Plane](../design/credential-plane.md)) | Unchanged |
| Retired signing key in JWKS | 960 s after retirement | Derived from the longer of the agent-token maximum and the workload-token lifetime, + 60 s leeway | |
| JWKS cache in verifiers | 300 s | `lifespan` | Today 3600 s |

**Considered: a 15-minute default.** A 900 s default would halve the refreshes during slow tool calls and is still inside the 5–15 minute range for platform-minted tokens. It was not chosen because the default sets the replay window for a leaked token, and until ADR-005's certificate binding (`cnf`) lands, lifetime is the only thing limiting that window. 900 s stays as the configurable maximum, so a deployment that sees refresh load can raise the default without amending this ADR.

## 11. Comparison

| | Today (code) | ADR-001 WST (§4.3.1–2) | This ADR |
| --- | --- | --- | --- |
| Who receives the token | The client-agent, every specialist, anything they call, the backend | The orchestrator and every agent (depth 1) | Each agent receives only its own token. The run record stays in the backend |
| `aud` | `prometheus-agents`, shared | Not specified, so shared in practice | One agent plus the backend |
| Actor named | No | No | `act.sub`, with earlier hops nested for audit |
| Scope | None | The whole workflow's `scope[]` | The agent's declared services ∩ the run ∩ the parent |
| Lifetime | 2 h | Up to 8 h, not renewable | 10 min; the run lives server-side, extended by approval |
| Revocation | None for this token | `jti` revocation list checked by the registry | The run record; the exchange route and broker refuse at once |
| Replay by a compromised or prompt-injected agent | At every agent and backend route, as the user, for 2 h | At every agent and the broker, with all workflow scope, for up to 8 h | A copy taken by another agent or from a log: only by its holder's audience, and it dies within 10 minutes, because only the holder can refresh it. The holder itself, if compromised: its own scope until its lineage, key or run is revoked |
| Which agent is asking | The `agent` field in the body, behind a shared `AGENT_SECRET` | The same | `act.sub`, which must equal the caller's own workload identity (a per-agent key now, the mTLS certificate after PPLT-353) |
| Orchestrator-only calls | Not enforced | An `orchestrator_only` claim, which any holder can present | Only the exchange route mints tokens for another agent, only for orchestrators, within the depth cap; ADR-005 §2.3 limits who can call agents |
| Authorization data | None | Roles, projects and ceiling frozen in the token | Run facts in the token; decisions made live by the PDP |
| Audit | `sub` | `sub`, `jti`, `workflow_id` | `sub`, the `act` chain, `jti` per node, `workflow_id`, so every broker issue traces to one node of the run |
| Sub-orchestrators | Pass-through, unbounded | Ruled out | Supported, with nested `act` and a depth cap (1 for now) |
| Build cost | — | WST claims and a revocation list | An exchange route, a workload-token route with per-agent keys, a mint per dispatch in the client-agent, SDK refresh, and new validation |

## 12. Options considered

**A. The WST in the chain (ADR-001 as written).** One token per workflow, passed unchanged to every agent. It needs the least new code. Rejected because every agent holds a token that works everywhere for the whole run, so one compromised agent, or a tool that leaks a token into a log, exposes every service in the run for hours. A token that is valid at every agent is exactly the pass-through that the MCP authorization spec and RFC 8693 rule out. It also gives the broker no way to tell which agent is asking.

**B. Per-agent tokens with a platform-held run record (chosen).** Described in this ADR. It costs one backend route, one mint per dispatch, and a refresh in the SDK. It delivers ADR-003's double bound in the token itself and not only in broker logic, and gives every audit row a node-level actor.

**B, phased.** Add `jti`, `typ` and `act` to today's per-turn token first, with a per-agent `aud` if that's cheap, and add the exchange route with the mTLS rollout (PPLT-347). Not chosen as the target, because the phase-1 token would still be valid at the backend for every agent of the turn. PPLT-31 may still use it as a build step; see [section 16](#16-migration-and-code-gaps-input-for-pplt-31).

**Interim agent authentication.** Keeping the shared `AGENT_SECRET` was rejected because the backend can't tell agents apart, so any agent could present another's stolen token (RFC 6749 §2 gives every client its own credentials). A per-agent random secret sent on every call was rejected because a long-lived bearer credential then crosses the wire on every request (RFC 6749 §4.4 keeps it at the token endpoint). The same flow authenticated by a per-agent shared secret instead of a key was close; it was not chosen because RFC 9700 §2.5 recommends asymmetric client authentication, and a key lets the backend hold only public material.

**The run record as a signed JWT.** Keeping the WST as a JWT held by the client-agent was considered. Rejected because a signed token can be neither revoked nor extended in place, and both operations matter for a run. The client-agent gets what it needs from its own agent token and the `workflow_id`.

## 13. Consequences

### Positive

- A copied agent token works only for its own holder, for its own services, and for at most its remaining minutes: another agent or a log reader can't present it to the backend or refresh it.
- The backend knows which agent is asking, from that agent's own key, before mTLS exists.
- Revoking a run, a session or a user stops new credentials at once, with no revocation list to distribute.
- Long runs no longer need long tokens: a human approval extends the run, and tokens stay short.
- Hierarchical orchestration can be switched on by raising one setting, without a new token design.
- Membership and EC/CUI eligibility changes take effect at the next check, as PPLT-34 requires.

### Negative

- Every dispatch costs one backend call to mint a token, and long tool calls cost a refresh every few minutes.
- The backend, the client-agent and the SDK all change in one coordinated release, plus a base-image bump for every agent.
- A compromised agent can keep using and refreshing its own tokens until its lineage, key or run is revoked, because they are bearer tokens. Certificate binding (PPLT-356) closes that.
- Per-agent keypairs are new deploy work until mTLS replaces them: generating them, mounting them, installing the public-key file, and rotating them.
- `sub` moves from the username to a UUID, which migrates Vault paths and every `user_id` column that holds a username.
- The PDP module becomes a dependency of every agent-facing route.

### Follow-on work

- Once this ADR is accepted, [Credential Plane](../design/credential-plane.md) closes its "Decisions needed" row 1, changes its WST section to the run record, and drops the `agent` field from the issue request. [User Proof Chain](../design/user-proof-chain.md) closes D-6.
- The ADR-001 owner applies [section 14](#14-proposed-amendments-to-adr-001) on Confluence. The PPLT-34 page marks CONFLICT-1 and CONFLICT-4 as resolved here.

## 14. Proposed amendments to ADR-001

| Section | Proposed text |
| --- | --- |
| §4.2.3 | "The hub's identity token carries identity claims only. Platform roles, project memberships and tag eligibility are platform records, mapped per IdP and decided live by the platform PDP (ADR-007 §9). They are not copied into delegated tokens." |
| §4.3.1 | "The WST is a run record held by the platform, not a bearer token. Agents receive per-agent tokens derived from it (ADR-007). The user's original tokens are never passed to agents." Replace the claim list with a reference to ADR-007 §4. |
| §4.3.2 | "Only orchestrators (agents tagged `prometheus:orchestrator`) obtain tokens for other agents, through the platform's exchange route, up to `MAX_ORCHESTRATION_DEPTH` (1 until Hierarchical Orchestration is approved). Each child token names its actor chain and never has a wider scope than its parent." Drop the `orchestrator_only` claim. |
| §4.3.3 | "Revocation marks the run record. The exchange route and the credential broker refuse every token of a revoked run. Agent tokens expire within 15 minutes." Drop the per-invocation revocation list. |
| §4.4.1, §4.4.2 | Replace "retrieves the user's `classification_ceiling` from the WST" and the `prometheus.projects[]` check with "asks the platform PDP, which uses the user's current tag eligibility and project membership; the agent token's `tag_ceiling` can only narrow the result." |
| §4.6 | "Approval actions require a live human session; the approver's authority is decided by the PDP from the user's current roles. No token carries approval authority. Agent tokens may reference approvals (`approval_refs`), which the platform verifies against the stored record." Drop `human_approval_authorized`. |

## 15. Open questions

| # | Question | Who decides |
| --- | --- | --- |
| Q-1 | Accept this ADR and the ADR-001 amendments. | Daniel Schwen |
| Q-2 | The freshness mechanism per IdP (SCIM, refresh re-check, login only) and the maximum eligibility ages (PPLT-34 Q-9). | PPLT-34 / PPLT-38 owners |
| Q-3 | Can an IdP be authentication-only (`trusted_for_tags = false`), and if so its users reach only `sensitive` and `public` content (PPLT-34 Q-15)? | Classification authority |
| Q-4 | The re-approval interval for runs longer than 8 h, and whether autonomous-operations runs need a different default (ADR-001 §4.8 item 1). | Autonomous Operations and Cyber Security leads |

## 16. Migration and code gaps (input for PPLT-31)

These are the places in today's code that this ADR changes. They are listed for PPLT-31's plan; this ADR changes no code.

| Area | Today | Change |
| --- | --- | --- |
| Minting | [`backend/app/identity.py`](../../backend/app/identity.py) `_mint_with_key`: `sub` = username, shared `aud`, no `typ`, `jti` or `act`, TTL 7200 s | Mint agent tokens per [section 4.2](#42-the-agent-token); add the run record and `POST /internal/tokens/exchange` |
| Backend verification | `identity.verify_user_token` requires `sub`, `exp`, `iat`, `iss`, `aud` only | Apply [section 7](#7-validation-rules), plus the run-record check |
| SDK verification | [`sdk/prometheus_api/agent/identity.py`](../../../sdk/prometheus_api/agent/identity.py): `PyJWKClient(cache_keys=True, lifespan=3600)`, shared `aud` | `cache_keys` off, `lifespan=300`, `aud` = own SPIFFE ID, `typ`, `act` and claim checks; read `agentToken`, accept `userToken` for one release |
| Pass-through | SDK `identity_metadata()` (`base.py`) and the client-agent's copy into every call (`tool_discovery.py`) forward the raw token | Remove forwarding; orchestrators call the exchange route, and the SDK refreshes the holder's own token |
| Token in a URL | Upload staging sends `user_token` as a query parameter ([`backend/app/a2a_client.py`](../../backend/app/a2a_client.py), `agents/client-agent/orchestrator/service.py`) | Send it in a header, so it never reaches access logs |
| `kid` | First 16 hex characters of SHA-256 over `n` (`signing_keys.compute_kid`, SDK `_compute_kid`) | Full RFC 7638 thumbprint; keep resolving old `kid` values until the keys that carry them are retired |
| JWKS retention | Retired keys stay published until an admin deletes them ([`routers/jwks.py`](../../backend/app/routers/jwks.py)) | Remove them automatically 960 s after retirement |
| User key | `sub` = `users.username`; Vault paths `secret/data/<resource>/{sub}`; `user_id` columns hold the username | `sub` = `users.id`. Migrate the Vault paths and the columns. `users` already has a UUID `id` and a unique `(provider, external_subject)` pair; PPLT-34 §5.4's account linking can later move that pair to a separate identities table without changing `sub` |
| Broker request | `/internal/credentials/issue` takes `agent` in the body | Take the agent from `act.sub`, checked against the caller's workload identity |
| Agent authentication | One shared `AGENT_SECRET` for the registry, the gateway and `/internal/` ([`routers/agent_registry.py`](../../backend/app/routers/agent_registry.py) `require_agent_secret`) | Per-workload keypairs and `POST /internal/workload-token` ([section 6.1](#61-workload-identity-until-mtls)); `AGENT_SECRET` stays only behind ADR-005 §2.5's dev flag |
| Configuration | `USER_IDENTITY_TTL=7200`, `USER_IDENTITY_AUD=prometheus-agents` | `AGENT_TOKEN_TTL_SECONDS=600` (capped by the code constant `AGENT_TOKEN_MAX_SECONDS=900`), `RUN_MAX_SECONDS=28800`, `MAX_ORCHESTRATION_DEPTH=1`; `USER_IDENTITY_AUD` retired |

A possible build order: (0) per-workload keys and the workload-token route, since every later step's caller check depends on them; (1) the SDK verifier fixes (`cache_keys`, `lifespan`, `typ`, claim checks) and the header instead of the query parameter, which help whatever else happens; (2) the run record, `typ`/`jti`/`act` and per-agent `aud` in the minted token, with the client-agent asking the backend for each specialist's token; (3) refresh and sub-orchestrator exchange; (4) the `sub` migration; (5) certificate binding with PPLT-356.

[adr-001]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/34866090
[adr-003]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/34866140
[adr-004]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/42041369
[adr-005]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/43319553
[pplt-34]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/35127425
