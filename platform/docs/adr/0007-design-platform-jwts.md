# ADR-007 Platform JWT Architecture: Per-Agent Tokens and a Platform-Held Run Record

| | |
| --- | --- |
| **Number** | ADR-007 |
| **Status** | Proposed 2026-12-07, revised 2026-12-16 to align with A2A v1.0.1 ([PPLT-706](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-706)). Not built. |
| **Approver** | Daniel Schwen |
| **Jira** | [PPLT-30](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-30), [PPLT-706](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-706). Unblocks [PPLT-31](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-31). Related: [PPLT-34](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-34), [PPLT-35](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-35), [PPLT-38](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-38), [PPLT-347](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-347), [PPLT-356](https://nstinl.atlassian-us-gov-mod.net/browse/PPLT-356) |
| **Amends** | [ADR-001][adr-001] §4.2.3, §4.3.1, §4.3.2, §4.3.3, §4.4 and §4.6 (proposed text in [section 14](#14-proposed-amendments-to-adr-001)) |
| **Resolves** | PPLT-34 CONFLICT-1 and CONFLICT-4, [ADR-005][adr-005] D-4, [Credential Plane](../design/credential-plane.md) "Decisions needed" row 1, [User Proof Chain](../design/user-proof-chain.md) D-6 |
| **Related** | [A2A Protocol Specification v1.0.1][a2a] (protocol version 1.0; §4.5, §7–7.6, §8.4, §13.1), [ADR-003 Agent-Scoped Credentials][adr-003], [ADR-004 Agent Registry and A2A Gateway][adr-004] (§7.3), [ADR-005 Agent Workload Identity (mTLS)][adr-005], [PPLT-34 Authorization draft][pplt-34], [Credential Plane for Agents](../design/credential-plane.md), [User Proof Chain](../design/user-proof-chain.md), [Hierarchical Orchestration](../design/hierarchical-orchestration.md), [Request-Scoped Agent Objects](../design/request-scoped-agent.md). A2A section numbers in this ADR are v1.0.1's. §7.6.4 is not in any release yet; it is cited from [`main` at `bdd9c9e`][a2a-main]. |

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

These are the rules from current practice (RFC 8693, RFC 9068, RFC 8705, the MCP authorization spec, the NIST SP 800-207 policy decision model, and the [A2A v1.0.1 specification][a2a]'s authentication, in-task authorization and data-access rules, §7 and §13.1) that drive the decisions:

- A token is minted for one audience and is never passed through to another. Each hop gets a new token.
- A delegated token names both parties: `sub` is the user and `act` is the agent acting for them.
- Effective access is the agent's declared need ∩ the user's rights ∩ policy, decided at call time by the resource, never by the agent or the LLM.
- A short expiry is the revocation mechanism for a bearer JWT. Tokens that the platform mints live minutes, not hours (the agent token at most 15, the interim workload token 15; [section 10](#10-lifetimes)).
- Tokens carry facts. Decisions that depend on data which changes (membership, eligibility) are made from the current record at request time.
- Users are keyed by a stable identifier, never a username or email.
- Credentials travel in transport headers, never in an A2A message. A2A handles identity "at the protocol layer, not within A2A semantics" (§7), and §7.3's "protocol-appropriate headers or metadata" means the transport's own: HTTP headers, or gRPC metadata. A2A servers also store messages in task history, so a token in the message body is kept and served back to anyone who can read the task.
- Every hop that carries a token is encrypted outside development (A2A §7.1: production deployments "MUST use encrypted communication"). In this ADR, "development" means one setting, `PROMETHEUS_DEPLOYMENT=development`; anything else, including no value, is treated as production ([section 16](#16-migration-and-code-gaps-input-for-pplt-31)).
- What an agent is allowed to ask for comes from a record the operator installs, never from what the agent publishes about itself. The agent card can narrow that record but never widen it.
- Every A2A task operation is scoped to the user who owns the task, and the check runs before the task store is read (A2A §13.1).

## 2. Decision

| # | Rule |
| --- | --- |
| J-1 | **Agents never receive the WST.** The WST becomes a **run record**: a row in admin-db that the backend owns and the client-agent refers to. Every agent, including the client-agent, receives an **agent token** minted for it alone. |
| J-2 | **An agent token has one agent audience.** `aud` names that agent's workload identity plus the backend's. A workload identity is the SPIFFE ID that the mesh issues to the workload ([section 4.4](#44-workload-identities)). It is opaque: no component reads a name, a role or a permission out of its path, and the backend maps it to an agent name only through the agent's grant (J-14). A token for agent X is rejected by agent Y, and the backend accepts it only from agent X (J-12). |
| J-3 | **An agent token names the actor.** `act.sub` is the agent's workload identity (J-2). Earlier hops nest inside `act` for audit only and never grant anything. The backend and the credential broker require `act.sub` to equal the caller's workload identity (J-12), and the `agent` field of the issue request is dropped. |
| J-4 | **Claims only narrow.** An agent token's `scope` is the run's scope ∩ the services in the agent's grant (J-14) ∩ the services that the agent's card declares ∩ the parent token's scope. Its `bindings` and `tag_ceiling` are likewise subsets of the parent's, and `tag_ceiling` is also cut to the tags that both the grant and the card accept. Nothing widens at any hop. A refresh copies every claim unchanged except `tag_ceiling`, which the PDP may narrow ([section 6](#6-the-exchange-route) step 7) but never widen. |
| J-5 | **Tokens carry run facts, not permissions.** Agent tokens carry `bindings` (the service instance and project that the user chose for the run) and `tag_ceiling` (the most-sensitive tags this node may touch). They never carry roles, project lists, IdP groups or tag eligibility. A policy decision point (PDP) decides from current platform records at every enforcement point ([section 9](#9-authorization-boundary)). |
| J-6 | **Delegation depth is policy, not token shape.** An agent whose grant marks it as an orchestrator (J-14) may exchange its own token for a child agent's token. That includes the client-agent, whose orchestrator status comes from its grant like any other agent's. A `prometheus:orchestrator` tag on a card grants nothing. The backend refuses past `MAX_ORCHESTRATION_DEPTH`, which is **1** until [Hierarchical Orchestration](../design/hierarchical-orchestration.md) is approved. ADR-001's `orchestrator_only: true` claim is dropped. |
| J-7 | **Agent tokens live 10 minutes** (`AGENT_TOKEN_TTL_SECONDS=600`). The hard maximum is `AGENT_TOKEN_MAX_SECONDS=900`, a constant in code: the backend refuses to start with a larger `AGENT_TOKEN_TTL_SECONDS`, and every verifier refuses a token whose `exp - iat` exceeds it ([section 7](#7-validation-rules)). A run lives on the server: `not_after` defaults to 8 h and is extended only by a fresh human approval. See [section 10](#10-lifetimes). |
| J-8 | **Approval authority comes only from a live session.** No token carries the right to approve. ADR-001's `human_approval_authorized` claim is dropped. An agent token may carry `approval_refs`, pointers to stored approval records that the backend verifies. |
| J-9 | **`sub` is the platform user ID** (`users.id`, a UUID). It is never the username, the email or the upstream IdP subject. |
| J-10 | **Revocation acts on the run record.** Revoking a run, a session or a user marks the run; the exchange route and the broker refuse from then on. One agent's tokens can be cut off alone by revoking its refresh lineage (`orig_jti`). Both are backend-side lookups; agents never fetch a revocation list, and tokens already issued expire within J-7's lifetime. |
| J-11 | **One validation helper with two profiles**, one for agent tokens and one for workload tokens ([section 7](#7-validation-rules)), and **one key-rotation procedure** ([section 8](#8-signing-keys-and-rotation)). |
| J-12 | **Every agent authenticates to the backend as itself.** Until ADR-005's mTLS is enforced (PPLT-353), each agent holds its own private key, provisioned at deploy, and uses it to get a short-lived **workload token** through `private_key_jwt` client authentication (RFC 7523, RFC 9700 §2.5). The shared `AGENT_SECRET` no longer authenticates any `/internal/` route ([section 6.1](#61-workload-identity-until-mtls)), except in development behind ADR-005 §2.5's migration flag ([section 16](#16-migration-and-code-gaps-input-for-pplt-31)). |
| J-13 | **A run's scope and bindings are fixed for its lifetime.** A change to what the user has linked, or to the bound project, applies to the next run. Revocations apply at once (J-10). |
| J-14 | **What an agent may ask for is an operator-held grant.** The operator installs one **agent grant** per workload identity: the agent's name, the URL the gateway forwards to, the services and actions it may use, the tags it accepts, the skills that need a human approval, and whether it is an orchestrator. Grants live in a file mounted into the backend, installed the same way as `workload_keys.json` ([section 3](#3-token-inventory), [section 6.1](#61-workload-identity-until-mtls)), so no agent can write its own. The exchange route and the gateway read only the grant and the registry's copy of the card. The card can narrow the grant but never widen it: a service, an action or a tag that the card declares and the grant doesn't is ignored, and a card can make one more skill need approval but can't remove the need for one that the grant lists. When the card is registered, the backend logs a warning naming the agent and the ignored items and returns them in the registration response, which the SDK logs at startup. |
| J-15 | **Platform tokens travel only in HTTP headers.** No platform token is placed in an A2A message (`message.metadata` or a part) on any hop, because A2A handles identity at the protocol layer, not within A2A semantics (§7, §7.3), and A2A servers keep messages in `Task.history`. Outside development, every hop that carries a token uses HTTPS (A2A §7.1). An agent that receives an A2A request finds its own agent token in `Authorization: Bearer`, and answers a missing or invalid one with 401 and `WWW-Authenticate: Bearer` (RFC 6750 §3, the challenge information that A2A §7.4 asks for). The backend puts it there: directly on the backend → client-agent hop, and on a call through the gateway by moving it from the caller's `X-Agent-Token`. Agent calls to the backend, the gateway included, carry the caller's workload token in `Authorization`. A route that needs an agent token takes it in `X-Agent-Token`, except the exchange route, which takes it in the request body ([section 6.1](#61-workload-identity-until-mtls)). This replaces the shared `AGENT_SECRET` on every A2A hop, with no transition period in which `userToken` is still read ([section 16](#16-migration-and-code-gaps-input-for-pplt-31)). |
| J-16 | **Every A2A task belongs to one user.** When an agent creates a task, it records the owner: the `sub` and `workflow_id` of the verified agent token. Every later operation on that task (`SendMessage` or `SendStreamingMessage` to it, `GetTask`, `CancelTask`, `SubscribeToTask` and the `*TaskPushNotificationConfig` operations) requires a token with the same `sub`, and `ListTasks` returns only that `sub`'s tasks. A mismatch answers `TaskNotFoundError`, so another user's task looks the same as one that doesn't exist. A request that carries a message also requires the message's `contextId` to equal the token's `conversation_id`. The check runs before the task store is read (A2A §13.1; [section 7](#7-validation-rules)). It also protects what stays in `Task.history` once tokens are gone: each message's call parameters, including the artifact references they carry. |
| J-17 | **An agent card describes an agent; it doesn't authorize it.** The registry's copy of the card is the only copy that platform components read, and the client-agent no longer fetches an agent's well-known card directly. Card signatures (A2A §4.4.7, §8.4) aren't used for any authorization decision, because authority comes from the grant (J-14). If cards are signed later, verifiers take the keys from a trusted store (A2A §8.4.3) and never follow `jku` ([section 7](#7-validation-rules)). |

## 3. Token inventory

| Token or record | Issuer | Holder | Audience | Format | Lifetime | Revocation | Verified by |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Upstream ID token | The user's IdP | Backend only, during the OIDC callback | The platform's OIDC client ID | IdP's choice | Discarded after login | — | `app/oidc.py` (`verify_id_token`) |
| Upstream access and refresh tokens | The user's IdP | Backend only; the refresh token is kept in Vault at `secret/data/idp/{sub}` for `idp_derived` services ([Credential Plane](../design/credential-plane.md)) | IdP-defined | Opaque or JWT | IdP-defined | Logout, unlink and offboarding revoke them upstream | The IdP; the broker uses them only to derive service credentials |
| Session cookie | Backend | Browser | Backend only | HS256 JWT (`sub`, `role`, `sid`, `exp`) | `BACKEND_TOKEN_TTL_SECONDS` | `revoked:sid:{sid}` in Valkey | Backend (`app/security.py`) |
| **Run record** (formerly the WST) | Backend | Backend; the client-agent knows its `workflow_id` | — (not a bearer token) | admin-db row | `not_after`, default 8 h, extended only by human approval | `status = revoked` | Backend, at every exchange and every broker issue |
| **Agent grant** | The operator, at deploy | Backend only (`agent_grants.json`, mounted read-only) | — (not a token) | JSON file keyed by workload identity | Until the operator changes the file | Removing or editing the entry takes effect within 5 s; a missing or unreadable file refuses every exchange | Backend: the exchange route at every dispatch and refresh, registration (the name and `url`), the gateway at every forward (the target's identity and `url`), and the broker at every issue |
| **Agent token** | Backend (`/internal/tokens/exchange`, and at turn start for the client-agent) | One agent. It travels only in `Authorization` or `X-Agent-Token`, never in an A2A message (J-15) | `[agent workload identity, backend workload identity]` | RS256 JWT, `typ: at+jwt` | 600 s default, 900 s maximum | Expiry, plus refusal of every exchange and broker call once the run is revoked | That agent (SDK), the backend's agent-facing routes, the broker |
| **Workload token** (interim, until PPLT-353). The agent's own identity, not the user's; unrelated to the WST | Backend (`/internal/workload-token`, against the agent's `private_key_jwt` assertion) | One workload | The backend's workload identity | RS256 JWT, `typ: workload+jwt` | 15 min (`WORKLOAD_TOKEN_TTL_SECONDS`) | Revoking the workload's key refuses it within 5 s ([section 6.1](#61-workload-identity-until-mtls)) | Backend, on every `/internal/`, registry and gateway call ([section 6.1](#61-workload-identity-until-mtls)) |
| User's stored service secret (DeepLynx key and secret, provider API key, OAuth refresh token) | The user, in Connected accounts ([Credential Plane](../design/credential-plane.md)) | Vault only, at `secret/data/<resource>/{sub}` (LLM keys at `secret/data/llm/<provider>/{sub}`); never in any token or A2A message | — (not a token) | Vault KV v2 entry | Until unlink, rotation or offboarding | Unlink or offboarding deletes it | The broker reads it to derive the service credential |
| Service credential (DeepLynx JWT, SLURM token; or the stored secret itself where the auth mode can't derive one, such as a provider API key) | Broker, per [Credential Plane](../design/credential-plane.md) | The requesting agent, in memory, for one operation | The target service | Service-defined | Derived: 5–60 min. Served: the stored secret's own lifetime | Service-defined; the grant is revoked in admin-db | The target service |

Every lifetime in this table, with its setting and where it is enforced, is listed in [section 10](#10-lifetimes).

**Run record, agent token and workload token are three different things.** The run record is what ADR-001's WST became: the user's run, held only by the backend. The agent token says "this agent, acting for this user, in this run", and is minted per agent from the run record. The workload token says only "this caller is agent X". It names no user and no run, and it stands in for the mTLS certificate until PPLT-353. A call from an agent to the backend carries both: the workload token proves who is calling, and the agent token says on whose behalf.

**The agent grant is what the operator allows an agent to ask for (J-14).** It is a file, not a token, and only the backend reads it. The deploy step that creates the workload keys writes it next to `workload_keys.json`, one entry per workload identity:

```json
{
  "spiffe://<trust-domain>/ns/prometheus/sa/artifact-debug-agent": {
    "agent_name": "artifact-debug-agent",
    "url": "http://artifact-debug-agent:8000",
    "services": [{"service_type": "deeplynx", "actions": ["read_artifact", "write_artifact"]}],
    "accepts_tags": ["sensitive"],
    "requires_approval": [],
    "orchestrator": false
  }
}
```

`services` uses the card's `service_type` names and actions ([section 4.3](#43-scope-format)), without the card's resources and selectors, which stay in `bindings`. A service with no `actions` means its implied `use` action, as on the card. `agent_name` is how the backend maps a workload identity to a registry name, so an agent can register only under its grant's name, and a workload with no grant can't register at all. `url` is the agent's A2A endpoint: registration refuses a card whose `url` differs, and the gateway forwards only there, so an agent can't point the backend at another address ([section 6.1](#61-workload-identity-until-mtls)). `requires_approval` lists the skill IDs that need a human approval before each call ([section 6](#6-the-exchange-route) step 8); a skill is gated when the grant lists it or the card marks it `requires_approval`, so a card that drops the flag doesn't drop the gate. The backend holds the file the same way it holds the key file: an immutable map, rechecked at most every 5 s by modification time and content hash, swapped in one assignment, and empty when the file is missing or doesn't parse ([section 6.1](#61-workload-identity-until-mtls)).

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
| `approval_refs` | The IDs of the human approvals that apply to this run. Each approval gets its own random ID when the user approves; its record holds the skill and the `params_hash` it covers as fields. The hash isn't the ID, so two approvals of the same parameters are two approvals, and each releases one call ([section 6](#6-the-exchange-route) step 8). |

### 4.2 The agent token

Minted by the client-agent's exchange for one dispatch to `artifact-debug-agent`:

```json
{"alg": "RS256", "typ": "at+jwt", "kid": "NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs"}
```

```json
{
  "iss": "prometheus-platform",
  "sub": "7f3a9c2e-4b1d-4e8a-9c55-0d2f6a1b3e77",
  "aud": ["spiffe://<trust-domain>/ns/prometheus/sa/artifact-debug-agent", "spiffe://<trust-domain>/ns/prometheus/sa/backend"],
  "client_id": "spiffe://<trust-domain>/ns/prometheus/sa/client-agent",
  "iat": 1791490120,
  "exp": 1791490720,
  "jti": "at_5b2f81d0c9e74a1f",
  "orig_jti": "at_5b2f81d0c9e74a1f",
  "act": {
    "sub": "spiffe://<trust-domain>/ns/prometheus/sa/artifact-debug-agent",
    "act": {"sub": "spiffe://<trust-domain>/ns/prometheus/sa/client-agent"}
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
| `aud` | Yes | The holder agent's workload identity and the backend's ([section 4.4](#44-workload-identities)) | Each verifier requires its own ID in the list |
| `client_id` | Yes | The component that requested this token (RFC 9068): the parent orchestrator's workload identity | Audit |
| `iat`, `exp` | Yes | Issue and expiry; `exp - iat` ≤ `AGENT_TOKEN_MAX_SECONDS` (900, J-7) | Every verifier ([section 7](#7-validation-rules)); the backend also refuses to start with `AGENT_TOKEN_TTL_SECONDS` above it |
| `jti` | Yes | Unique per token | Audit, and every broker issue row |
| `orig_jti` | Yes | The `jti` of the token first minted for this dispatch; equal to `jti` until the first refresh | The backend and the broker refuse a revoked lineage ([section 5.2](#52-sub-orchestrators-long-calls-and-revocation)) |
| `act` | Yes | `act.sub` is the holder agent. Nested `act` lists earlier hops, for audit only | The backend and the broker require it to equal the caller's workload identity ([section 6.1](#61-workload-identity-until-mtls)) |
| `scope` | Yes | Space-delimited (RFC 9068), each item fully expanded to `<service>/<action>` ([section 4.3](#43-scope-format)) | The broker, which also checks the agent's grant, its card and `allowed_scopes` ([Credential Plane](../design/credential-plane.md) "Agent flow") |
| `workflow_id` | Yes | The run | The backend and the broker look up the run record and refuse when it isn't `active` |
| `conversation_id` | Yes | The conversation of the run | The backend's agent-facing routes (interactions, agent state) |
| `depth` | Yes | 0 for the client-agent's own token, +1 per exchange | The exchange route, on a dispatch: when `depth` + 1 would exceed `MAX_ORCHESTRATION_DEPTH`, it refuses with 403 `depth_exceeded` ([section 6](#6-the-exchange-route) step 4) and mints nothing. A token at the maximum depth stays valid for its holder's own work and refreshes, but can't dispatch further |
| `bindings` | When the scope names a bindable service | Only the bindings of services in this token's `scope` | The broker refuses another value (`scope_not_bound`) |
| `tag_ceiling` | Yes | The parent's `tag_ceiling` ∩ the grant's `accepts_tags` ∩ the card's `accepts_tags`; the dispatch is refused unless it covers the call's context tags ([section 6](#6-the-exchange-route) step 6). Restrict-only. An empty list allows only `public` content | The PDP, at every read and model call ([section 9.2](#92-what-bindings-and-tag_ceiling-mean)) |
| `approval_refs` | Only for a dispatch to a gated skill | The approvals that release this call | The backend and the broker, against the stored approval record (J-8) |
| `call` | With `approval_refs` | `{"skill", "call_id", "params_hash"}` of the approved call | The A2A gateway refuses a forwarded call that doesn't match ([section 6](#6-the-exchange-route) step 8) |
| `task_id` | Only on a continue token | The A2A task this token resumes ([section 6](#resuming-a-paused-task)) | The A2A gateway requires the forwarded message's `taskId` to equal it |

**Why the audience includes the backend.** With the backend in `aud`, one token lets the agent call its own platform APIs: the credential broker, interactions and agent state. Another agent can't use it at either end: not at an agent, because its ID isn't in `aud`, and not at the backend, because the backend requires the caller's workload identity to equal `act.sub` (J-12). A second token with only the backend audience was considered and not chosen: it doubles the minting and adds no protection that the workload-identity check doesn't already give.

The example shows the reduction at work: the run is cleared for `ec:tool-a` and binds SLURM, but this agent's grant names only DeepLynx and doesn't accept `ec:tool-a`, so neither reaches its token, whatever its card declares.

### 4.3 Scope format

The run record, the agent grant, the agent card and the agent token all use one vocabulary, and the backend expands every value to full items before it compares them.

- A **scope item** is `<service>/<action>`, for example `deeplynx/read_artifact`. `<service>` is the resource name of a row in the `service_types` table (it may contain `:`, as in `llm:anthropic`), and `<action>` is one of that row's `allowed_scopes` actions. `service_types` is the admin-db resource registry defined in [Credential Plane](../design/credential-plane.md#current-resources) and built by PPLT-31: one row per service type, with `allowed_scopes` set by a platform administrator. A service type whose `allowed_scopes` lists no actions (an `llm:*` key) has the implied single action `use`, so its only item is `<service>/use`. The admin never lists `use`, and an agent card asks for it by declaring the service without actions. There is no `*` action: "every action" is written as a bare service name, which only the run record may use and which is expanded when the run is created.
- A **bare service name** (`deeplynx`) is shorthand for every action in that service type's `allowed_scopes`. The run record uses it, because a run is bounded by what the user linked, not by any one agent's needs.
- The **agent grant** contributes the actions its `services` entries list, each prefixed with the entry's `service_type` ([section 3](#3-token-inventory)). It is the most the agent can get.
- The **agent card** contributes the actions its `services` entries declare (`services[].scopes[].actions`, [Credential Plane](../design/credential-plane.md) "Agent flow"), each prefixed with the entry's `service_type`. They count only where the grant lists them too (J-14).
- The **agent token** always holds expanded items, never bare names, so a verifier never needs the registry to read it.

The dispatch scope of [section 6](#6-the-exchange-route) step 6 is computed as `expand(run.scope) ∩ expand(grant) ∩ expand(card) ∩ subject.scope ∩ allowed_scopes`, as sets of items. The card's scope resources and selectors (for example a `project` resource with `${binding.deeplynx.project_id}`) stay in `bindings` and in the broker's issue request; they aren't part of a scope item.

**Scope is per agent, not per skill.** A dispatch names one skill, but its token gets the scope of the whole agent, because grants and cards declare `services` per agent. Narrowing to the dispatched skill would keep, for example, a write action out of the token for a read-only skill. It needs a per-skill `services` declaration, which [Credential Plane](../design/credential-plane.md) doesn't have yet, so it is left for after the MVP ([section 15](#15-open-questions) Q-5).

### 4.4 Workload identities

A **workload identity** is a SPIFFE ID, `spiffe://<trust-domain>/ns/<namespace>/sa/<service-account>`. That is the form Istio issues and requires, including when SPIRE is its CA ([Istio 1.28, SPIRE integration][istio-spire]), and the form the backend already reads from the mesh ([`agent_identity.py`](../../backend/app/agent_identity.py)). The platform's convention:

- Every workload runs under its own ServiceAccount, named after its registry name (`client-agent`, `artifact-debug-agent`), in the `prometheus` namespace. The backend is `backend`, and a viewer-only service uses its service name. Two workloads that share a ServiceAccount can't be told apart.
- The trust domain is unique to the installation ([SPIFFE ID standard][spiffe-id] §2.1.1), for example a subdomain of a domain INL owns. Istio's default, `cluster.local`, isn't. Its value is open question Q-6. It is set once, as `WORKLOAD_TRUST_DOMAIN` in the platform's `.env` in Compose or in the deployment's configuration in Kubernetes, and every step that assigns an ID reads it from there.
- Each workload is told its own ID at deploy (`WORKLOAD_SPIFFE_ID`), the same way it gets its private key, and uses it as its expected audience ([section 7](#7-validation-rules)).
- IDs are written in lowercase and compared as exact strings. The SPIFFE ID standard requires a lowercase trust domain (§2.1), and a ServiceAccount name is a lowercase Kubernetes (RFC 1123) name, so an agent's registry name must be one too.

The ID is opaque (J-2). SPIFFE leaves the meaning of the path to the operator (SPIFFE ID §2.2) and warns against making security decisions on information whose meaning the issuer and the consumer haven't agreed on (§4.1.3). So no component reads an agent's name or role from the path: the name comes from the agent's grant and so does orchestrator status (J-14). This replaces [ADR-005][adr-005] §2.1's logical IDs (`spiffe://prometheus/agent/<name>`, `spiffe://prometheus/orchestrator/client-agent`), which Istio can't issue and whose path carried a role.

The interim workload token ([section 6.1](#61-workload-identity-until-mtls)) uses the same IDs: `workload_keys.json` and the grant file are keyed by them, and the token's `sub` is one. Under Docker Compose there is no mesh, and the deploy step assigns IDs of the same form. When PPLT-353 makes the mesh certificate the caller identity, no ID changes.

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
  BE->>CA: A2A SendMessage<br/>Authorization: Bearer (agent token: aud = client-agent, depth 0)<br/>no token in the message
  Note over CA: SDK verifies the token (section 7)<br/>the LLM picks a tool call (it sees no token)
  CA->>BE: POST /internal/tokens/exchange<br/>Authorization: workload token<br/>body: own agent token, audience = specialist, skill
  Note over BE: caller = act.sub? run active? may delegate? depth?<br/>scope = run ∩ grant ∩ card ∩ parent, then PDP check
  BE-->>CA: agent token (aud = specialist, act = specialist, 10 min)
  CA->>BE: POST /a2a/{specialist}<br/>Authorization: workload token<br/>X-Agent-Token: specialist's agent token
  Note over BE: gateway: workload token valid? caller = token's client_id?<br/>aud contains the specialist? call matches (step 8)?
  BE->>SA: forward<br/>Authorization: Bearer (specialist's agent token)
  Note over SA: SDK verifies: aud contains self, typ, iss, exp, act.sub = self<br/>else 401, WWW-Authenticate: Bearer
  SA->>BE: POST /internal/credentials/issue<br/>Authorization: workload token<br/>X-Agent-Token: own agent token
  Note over BE: caller = act.sub? run active? item in scope?<br/>grant, card, allowed_scopes, binding, consent
  BE-->>SA: short-lived service credential
```

The model only proposes the next call. It never sees a token and can't act on its own: the client-agent's code carries out the call through the exchange route and the gateway, and every check happens there ([section 1.3](#13-principles-applied)). The model call itself is the client-agent's own request to its provider. It uses the platform's key for the `LLM_CONFIG_PROFILE` provider, or the user's `llm:<provider>` key when the broker issues one ([Credential Plane](../design/credential-plane.md#inference-keys)), and needs no agent token. That Credential Plane section still describes the broker returning a LiteLLM virtual key; the LiteLLM proxy has since been removed, so the broker serves the user's stored provider key, in memory for one call ([section 3](#3-token-inventory)), until that section is updated.

**No token is in an A2A message, on either hop (J-15).** The backend sends the client-agent its agent token as `Authorization: Bearer` on the A2A request. The client-agent sends a specialist's agent token to the gateway in `X-Agent-Token`, beside its own workload token in `Authorization`. The gateway checks both, removes the caller's headers, and forwards the agent token to the specialist as `Authorization: Bearer`, so the specialist sees the same header on either hop. The specialist's SDK verifies it ([section 7](#7-validation-rules)) before it reads the JSON-RPC body, and answers a missing or invalid token with HTTP 401 and `WWW-Authenticate: Bearer` (RFC 6750 §3). `message.metadata` keeps only fields that aren't credentials, such as `skillId` and `inputSources`.

There is no transition release. Neither `userToken` in the message nor the shared `AGENT_SECRET` bearer is accepted on any A2A hop once this ships, so the backend, the client-agent, the SDK and every agent's base image change together ([section 13](#13-consequences), [section 16](#16-migration-and-code-gaps-input-for-pplt-31)).

### 5.2 Sub-orchestrators, long calls and revocation

- **Sub-orchestrator.** An agent whose grant marks it as an orchestrator (J-14) calls the exchange route with its own token as the subject. The child token gets `depth` + 1, an `act` with the parent nested inside it, and a scope no wider than the parent's. The backend refuses with `depth_exceeded` past `MAX_ORCHESTRATION_DEPTH`. A specialist whose grant doesn't make it an orchestrator gets `not_an_orchestrator`.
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

  This needs the run record to store the `sid` that started it. From that moment the exchange route, the gateway (its check 4, [section 6.1](#61-workload-identity-until-mtls)) and the broker refuse every token for the run, because all three look up the run record on every call, so a token issued before the revocation and not yet forwarded never reaches an agent. A copy presented straight to its own agent, without the gateway, is still accepted there until it expires (at most `AGENT_TOKEN_MAX_SECONDS`, [section 10](#10-lifetimes)): it reaches that agent's skill code and that user's tasks at that agent (`GetTask`, `CancelTask`), but it can no longer get a credential, a refreshed token or a child token. The mTLS certificate (PPLT-353) closes that path, because agents then accept A2A requests only from the backend.

### 5.3 What the agent card declares

A2A clients learn how to authenticate to an agent from its card (A2A §7.3). Every agent card declares the platform's schemes in A2A v1.0 form. A2A's `SecurityScheme` (§4.5.1) follows the [OAS 3.2 Security Scheme Object][oas-3.2], except that OAS's `type` field becomes a oneof: `httpAuthSecurityScheme` for OAS `type: http`, and `mtlsSecurityScheme` for `type: mutualTLS`.

```json
"securitySchemes": {
  "prometheus_agent_token": {
    "httpAuthSecurityScheme": {
      "description": "Prometheus agent token (ADR-007 section 4.2)",
      "scheme": "Bearer",
      "bearerFormat": "JWT"
    }
  }
},
"securityRequirements": [
  {"schemes": {"prometheus_agent_token": {"list": []}}}
]
```

- **`scheme`** is an HTTP authentication scheme name from the IANA registry of RFC 9110 §16.4.1, which is what OAS 3.2 cites. A2A's own field comment still cites RFC 7235, which RFC 9110 replaced.
- **`bearerFormat`** is a hint for people and tools, not a check. Verifiers still require `typ: at+jwt` ([section 7](#7-validation-rules)).
- **Declaring a scheme doesn't require it.** `securityRequirements` does, with the semantics of the [OAS 3.2 Security Requirement Object][oas-3.2-secreq] (§4.30): all schemes named in one entry are required together, and any one entry is enough. A card has exactly one entry. It never has an entry with no schemes (`{"schemes": {}}`), because that allows anonymous access, and it has no entry for the retired `AGENT_SECRET` (J-15).
- **The scope list stays empty.** In A2A v1.0 each scheme's scopes are wrapped in a `StringList` (`{"list": [...]}`; a serializer may drop the empty list and write `{}`, which means the same). The agent token carries its `scope` in its claims, and the services an agent needs stay in the card's Prometheus `services` field ([section 4.3](#43-scope-format)), so the card lists no OAuth scopes.
- **After PPLT-353** the card adds `"prometheus_workload_mtls": {"mtlsSecurityScheme": {"description": "Prometheus workload certificate (ADR-005)"}}`, and the one entry becomes `{"schemes": {"prometheus_workload_mtls": {"list": []}, "prometheus_agent_token": {"list": []}}}`: mTLS **and** the bearer token, never mTLS alone. The certificate replaces the workload token as proof of who is calling. It doesn't replace the agent token, which still says on whose behalf.
- **The card describes the specialist's own endpoint**, the URL the gateway forwards to, which must equal the `url` in the agent's grant ([section 3](#3-token-inventory)). The client-agent's side of the gateway, with the workload token in `Authorization` and the agent token in `X-Agent-Token`, is internal to the platform. It is defined in [section 6.1](#61-workload-identity-until-mtls) and isn't on any card.

**Where card metadata is read from (J-17).** The registry's copy of the card, written when the agent registers, is the only copy that platform components read. The exchange route reads skills and `accepts_tags` from it, and the client-agent reads per-skill metadata such as `inputSchema` from it instead of fetching each agent's well-known card. Card signatures (A2A §4.4.7, §8.4) are not used for authorization: what an agent may do comes from its grant (J-14), and a signature would add nothing to a copy that the backend received from an authenticated registration. If signing is adopted later for cards that come from outside the platform, verifiers take the keys from a trusted key store (A2A §8.4.3) and never follow `jku` ([section 7](#7-validation-rules)).

### 5.4 How this ADR meets A2A §7.6.3

A2A §7.6.3 makes two recommendations for credentials that are exchanged in band and pass through a chain of agents. It is written about credentials obtained during `TASK_STATE_AUTH_REQUIRED`. This ADR applies it to the platform's agent token by analogy, because §7.6.3's concern, a credential propagating through a chain of agents, is the reason the per-agent token exists.

| §7.6.3 recommendation | How this ADR meets it | What stays open |
| --- | --- | --- |
| Credentials SHOULD be bound to the agent that originated the request, so that only that agent can use them | Moving the token to a header doesn't bind it; a token in a header is still a bearer token. The binding comes from the token model. J-2 gives each token one agent audience, so another agent refuses a copy. J-3 names the holder in `act.sub`, and J-12 makes the backend and the broker require the caller's workload identity to equal it, so a copy is useless at the backend too. Only the holder can refresh it ([section 5.2](#52-sub-orchestrators-long-calls-and-revocation)) | The holder's own audience still accepts a copy: whoever presents a stolen token to the agent it was minted for is believed. Certificate binding (`cnf.x5t#S256`, PPLT-356) closes this. Until then, J-7's 10-minute lifetime (900 s at most) is how long a copy stays usable |
| Credentials containing sensitive information SHOULD be readable only by the agent that originated the request, for example by encryption | The token travels in a header and never in an A2A message, so it isn't stored in `Task.history` or returned by GetTask (J-15). The token itself isn't encrypted, because it holds run facts (user ID, run, scope, bindings, tag ceiling) and no secret values ([section 3](#3-token-inventory)). The hop is: outside development every hop that carries a token uses HTTPS, as A2A §7.1 requires of production deployments (J-15) | Docker Compose's internal hops are plain HTTP today (`REGISTRY_URL`, `CLIENT_AGENT_URL`, `JWKS_URL` and the agents' card URLs all default to `http://`), so in development a token can be read on the container network. Outside development, TLS comes from the mesh (PPLT-353) or from a TLS-terminating proxy in front of each service, and the backend and the SDK refuse an `http://` URL for any of these ([section 16](#16-migration-and-code-gaps-input-for-pplt-31)) |

## 6. The exchange route

`POST /internal/tokens/exchange` is an agent route, like `/internal/credentials/issue`. nginx and the Vite proxy never forward `/internal/` from a browser. The request follows the RFC 8693 shape, as JSON:

```json
{
  "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
  "subject_token": "<the caller's own agent token>",
  "subject_token_type": "urn:ietf:params:oauth:token-type:access_token",
  "requested_token_type": "urn:ietf:params:oauth:token-type:access_token",
  "audience": "spiffe://<trust-domain>/ns/prometheus/sa/artifact-debug-agent",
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

The request is one of three kinds:

- A **refresh** when `audience` equals the subject token's `act.sub`.
- A **continue** when the request names a `task_id`: a new message to a task that the caller dispatched earlier and that paused in `TASK_STATE_INPUT_REQUIRED` or `TASK_STATE_AUTH_REQUIRED` ([Resuming a paused task](#resuming-a-paused-task) below).
- A **dispatch** otherwise: a new call that starts a new task.

`skill` and `call_id` are required for a dispatch and a continue, and `params_hash` for a dispatch and a continue that sends a message; all three are ignored for a refresh. A continue for `GetTask`, `CancelTask` or `SubscribeToTask` sends no parameters and omits `params_hash` ([Resuming a paused task](#resuming-a-paused-task)). The backend checks, in order, and the first failure decides:

1. The caller presents a valid workload identity ([section 6.1](#61-workload-identity-until-mtls) today, the mTLS certificate after PPLT-353), and that identity equals the subject token's `act.sub`. Else 401 `invalid_client`.
2. The subject token passes [section 7](#7-validation-rules) with the backend as the audience. Else 401 `invalid_token`.
3. The run named by `workflow_id` is `active` and now + the new lifetime ≤ `not_after` (the lifetime is cut to fit; if less than 60 s would remain, the request fails). Else 403 `run_inactive`.
4. Dispatch only: the subject's grant marks it as an orchestrator (J-14), else 403 `not_an_orchestrator`; and `depth` + 1 ≤ `MAX_ORCHESTRATION_DEPTH`, else 403 `depth_exceeded`. A card tag is never consulted.
5. Dispatch: the target agent has a grant and a registered card, else 404 `unknown_agent`; and the registry's copy of its card declares `skill`, else 404 `unknown_skill`. Continue: the backend holds a task binding for this run, target and `task_id`, made by the caller's earlier dispatch, and its skill is `skill`; else 404 `unknown_task`.
6. The new token's claims are computed, each no wider than the subject's. For a refresh they are copied from the subject unchanged, except that step 7 may narrow `tag_ceiling`. For a dispatch: `scope` = `expand(run.scope) ∩ expand(grant) ∩ expand(card) ∩ subject.scope ∩ allowed_scopes`, as defined in [section 4.3](#43-scope-format), where the grant and the card are the target's; `bindings` = the subject's bindings for the services left in `scope`; `tag_ceiling` = the subject's `tag_ceiling` ∩ the target grant's `accepts_tags` ∩ the target card's `accepts_tags`. For a continue, every claim is copied from the dispatch token recorded in the task binding, except that step 7 may narrow `tag_ceiling` and step 8 may replace `call.params_hash` and `approval_refs`. The backend then works out the call's **context tags** itself, never from the request: the conversation's current tag set plus the tags of every artifact the call's parameters reference. If any context tag is outside the new `tag_ceiling`, the dispatch is refused with 403 `tags_not_accepted` (PPLT-34 §8.2: the agent's `accepts_tags` must cover the context); it is never narrowed silently. An empty scope is allowed (an agent that needs no services still gets an identity token). The bookkeeping claims are set as follows. A dispatch gets a new `jti`, `orig_jti` equal to that new `jti`, `act` = `{"sub": <target workload identity>, "act": <the subject's act>}`, `depth` = the subject's `depth` + 1, `client_id` = the subject's `act.sub`, and `call` and `approval_refs` from step 8. A refresh gets a new `jti` and keeps the subject's `orig_jti`, `act`, `depth`, `client_id`, `call` and `approval_refs`. A continue gets a new `jti`, keeps the dispatch token's `orig_jti`, `act`, `depth`, `client_id`, `call` and `approval_refs`, and adds `task_id`. All three copy `iss`, `sub`, `workflow_id` and `conversation_id` from the subject, set `iat` to now, and set `exp` per step 3.
7. The PDP allows `agent.invoke` for this user, agent and project (PPLT-34 §8.2 Plane 1), else 403 `forbidden`, with the rule that decided. The PDP then removes from the new `tag_ceiling` every tag the user is no longer eligible for (Plane 2). If that leaves a context tag of this call uncovered, the dispatch is refused with 403 `tags_not_accepted`; otherwise it goes ahead with the smaller ceiling, so losing one tag blocks only the work that needs it. Both checks run for refreshes and continues too, which is what makes them check points: they can shrink the ceiling but never grow it.
8. Dispatch and continue: if the skill requires approval, an approval in the run's `approval_refs` must match the skill and `params_hash`, else 403 `approval_required`. A skill requires approval when the target's grant lists it in `requires_approval` or the registry's copy of its card marks it `requires_approval` (J-14); the backend reads nothing else, so an agent that re-registers its card without the flag keeps the gate its grant sets. On a match, the token gets that approval's ID in `approval_refs` and a `call` claim (`{"skill", "call_id", "params_hash"}`). A continue whose `params_hash` equals the dispatch token's needs no new match. When the resumed message's parameters differ, because the specialist asked for more input, it needs an approval of the new hash, and its `call` carries the new `params_hash` with the original `call_id`, and its `approval_refs` the new approval's ID. An approval covers exactly the parameters the user saw.

   **`params_hash`** is `sha256:` followed by the lowercase hex SHA-256 of the canonical call, so the client-agent, the approval record and the gateway hash the same bytes. One SDK helper (`prometheus_api.canonical_params_hash`) computes it for all three:

   - The input is the JSON object `{"skill": <skillId>, "params": <parameters>}`. `skillId` is the value of the message's `metadata.skillId`. The parameters are the JSON object parsed from the message's one text part, which is where the client-agent puts them today, or `{}` when the message has no part.
   - That object is serialized with the JSON Canonicalization Scheme (RFC 8785). The text part is parsed and re-serialized, not hashed as sent, so whitespace and key order don't change the hash.
   - Nothing else in the message is hashed: not `messageId`, `contextId`, `taskId`, the rest of `metadata`, or the JSON-RPC envelope. Those fields change between a call and its resumption, and the gateway checks the ones that matter on their own (below). Because the hashed values come from a JSON string inside the text part and not from protobuf fields, A2A §8.4.1's field-presence rule has nothing to apply to: a parameter is hashed if it is in the JSON and absent if it isn't.
   - An artifact or file is hashed by the reference that the parameters carry (an artifact ID or a `deeplynx://` URI), as the string sent, never by its content. Step 6's context-tag check reads the referenced artifact's tags at dispatch time.
   - The helper refuses input that RFC 8785 can't hash exactly: duplicate member names, strings that aren't valid Unicode, and any integer outside ±(2^53 − 1), because RFC 8785 serializes every number as an IEEE 754 double. A skill that takes larger integers declares them as strings in its `inputSchema`.
   - A call to a skill that requires approval has at most one part, and it is a text part. The gateway refuses a call bound to an approval that carries a file or data part (403 `call_mismatch`), since no rule above covers one.

   **The A2A gateway** (`POST /a2a/{agent_name}`) enforces the `call` claim when it forwards. It recomputes the hash of the forwarded message and requires it to equal `call.params_hash`, and requires `metadata.skillId` to equal `call.skill` and the token's `aud` to contain the target `{agent_name}`'s workload identity, else 403 `call_mismatch`. **An approval is used once.** The record is kept per approval, not per `call_id`, because the client-agent chooses `call_id` and a new one must not make an approval release a second call. On the first forward of a token that carries `call`, the gateway writes, for each approval ID in the token's `approval_refs`, the field `approval:{approval_id}` in the run's gateway record with the token's `call_id` as its value (an `HSETNX`, [section 6.1](#where-the-backend-keeps-replay-and-task-records)). When the field already holds another `call_id`, that approval has released another call, and the gateway refuses with 403 `call_consumed`. When it holds the same `call_id`, the gateway forwards only a continue token for that call's task; a second dispatch token for the same call gets `call_consumed`. A continue that carries an approval of new parameters (step 8) records that approval the same way. If the request was never sent (the connection was refused, the connect timed out, or the TLS handshake failed), the gateway deletes the fields that this forward wrote, so a call that never reached the specialist doesn't use up its approval. Once any of the request has been sent, a failure or a timeout keeps the record, because the specialist may already have acted, and the user approves again to retry. This follows A2A §7.6.4 (draft), which leaves the scope of an authorization to the implementation and says it doesn't carry over to later messages: here one approval releases one call. A continue token for that call's task is the only token that may carry the same `call_id` again, and each continue token is itself forwarded at most once (by `jti`). The client-agent still keeps `call_id` unique within a run, for audit, but the single-use rule doesn't depend on it.
9. The backend mints the token and writes an audit row (`token_exchanged`: `jti`, `sub`, `act` chain, `workflow_id`, audience, scope hash, depth, the kind of exchange, and `task_id` for a continue).

#### Resuming a paused task

A specialist that pauses in `TASK_STATE_INPUT_REQUIRED` or `TASK_STATE_AUTH_REQUIRED` is resumed by a new message to the same task: the client-agent re-sends the call with the same `taskId`. Each resumed message gets its own token from a **continue** exchange, made just before it is sent. A token from the dispatch, or from an earlier continue, is never reused for it: an authorization obtained while a task was paused doesn't authorize the next message on that task (A2A §7.6.4, draft), and here each message is authorized on its own.

- **The task binding.** When the gateway relays the first response from a dispatch that names a task (`Task.id`), it records a binding: the run, the target agent, the `task_id`, the skill, and the dispatch token's claims. The binding is kept in the run's gateway record for as long as the run lives ([section 6.1](#where-the-backend-keeps-replay-and-task-records)). Step 5 requires it, and step 6 copies the new token's claims from it, so a continue can only resume a task that this caller started in this run, for the same skill, and never gets a wider token than the dispatch did.
- **What a continue keeps.** `orig_jti`, `act`, `depth`, `client_id`, `call` and `approval_refs` stay those of the dispatch (apart from step 8's new parameters), so the audit trail and a lineage revocation (J-10) cover every message of the task. The token adds a `task_id` claim. The gateway refuses a continue token on a message whose `taskId` differs from it, or on a message with no `taskId`, so a continue token can't start a new task (403 `call_mismatch`).
- **When it is allowed.** Only while the run is `active` (step 3), and only after the PDP allows it again (step 7). A continue is a check point, like a refresh. The backend doesn't track the task's state: an agent refuses a message to a task in a terminal state with `UnsupportedOperationError` (A2A §3.1.1), and reading or cancelling a task that is still working is a normal use of a continue.
- **Other operations on the task.** `GetTask`, `CancelTask` and `SubscribeToTask` on a task the caller started (A2A §7.6.2 has a client subscribe or poll while a task waits for authorization) also use a continue token for its `task_id`. They send no parameters, so the request omits `params_hash` and step 8 doesn't apply. Each one costs an exchange, because the gateway forwards each token once. The client-agent streams its calls (`SendStreamingMessage`) and doesn't poll, so in practice that cost is one exchange per resumed message and per dropped stream it reconnects with `SubscribeToTask`. A client that polls pays an exchange per poll, which is a reason not to poll, not a reason to let a token be forwarded twice.
- **The backend → client-agent hop.** When the client-agent's own turn task is paused and the user answers, the backend sends the answer to that task with a client-agent token that it mints directly, as at turn start. The client-agent's turn task is never resumed with an earlier token either. The resumed turn keeps its run while the run is `active`: the token carries the same `workflow_id`, so the run's approvals and the task bindings of its specialist calls still apply. If the run has ended meanwhile, the backend starts a new run for the answer. The client-agent's turn task still resumes, because its owner check is on `sub` alone ([section 7.1](#71-task-access)), but the specialist tasks of the old run can't, because their bindings ended with it (step 5 answers `unknown_task`), so the client-agent dispatches those calls again.

#### Refusals and A2A task states

A2A §7.6.1 says an agent that needs the client to fulfil an authorization keeps a Task, moves it to `TASK_STATE_AUTH_REQUIRED`, and includes a `TaskStatus` message that explains what is needed. Only two refusals in this design can be resolved that way, by the user, inside the run: an approval and a credential grant. Every other refusal either fails the task or goes back to the client-agent's model as a failed tool call. Refusals at the exchange route and the gateway happen before any specialist task exists for the call, so they change the client-agent's own turn task. Refusals at the broker happen inside the specialist's task, so they change that task, and the client-agent passes an `AUTH_REQUIRED` up to the backend's turn by moving its own turn task to `TASK_STATE_AUTH_REQUIRED` with the same explanation (A2A §7.6.2).

| Refusal | Where | Task that changes state | New state | `TaskStatus` message |
| --- | --- | --- | --- | --- |
| `approval_required` | Exchange, step 8 | The client-agent's turn task | `TASK_STATE_AUTH_REQUIRED` | The skill, the parameters to approve and their `params_hash`. The backend shows them as an approval request; once the user approves in a live session (J-8), the client-agent's turn resumes and it retries the exchange |
| `grant_required` | Broker | The specialist's task, then the client-agent's turn task | `TASK_STATE_AUTH_REQUIRED` | The resource and the broker's `request_id`. The backend shows the credential request; after the decision, the client-agent resumes the specialist's task with a continue exchange and the specialist asks the broker again |
| `run_inactive` | Exchange, step 3; broker | The task where it happened: the client-agent's turn task, or the specialist's task and then the turn task | `TASK_STATE_FAILED` | The run was revoked or has expired; the user starts a new request |
| `invalid_client`, `invalid_token` | Exchange, steps 1–2; gateway; broker | The client-agent's turn task, or the specialist's task | `TASK_STATE_FAILED` | A platform authentication fault. The text names no token or key; the backend logs the detail |
| `not_linked` | Broker | The specialist's task | `TASK_STATE_FAILED` | The resource the user hasn't linked. A run's scope is fixed (J-13), so linking it now applies to the next request, which the message says |
| `forbidden`, `tags_not_accepted` | Exchange, steps 6–7 | None. The client-agent's turn task stays `TASK_STATE_WORKING` | — | Returned to the client-agent's model as a failed tool call, with the rule that decided, so it can explain the refusal or choose another agent |
| `not_an_orchestrator`, `depth_exceeded`, `unknown_agent`, `unknown_skill`, `unknown_task`, `call_mismatch`, `call_consumed` | Exchange, steps 4–5; gateway | None. The client-agent's turn task stays `TASK_STATE_WORKING` | — | Returned to the model as a failed tool call. Each one means the orchestrator asked for something it can't have, and each is audited |
| `not_declared`, `scope_not_declared`, `action_not_declared`, `scope_not_allowed`, `scope_not_bound` | Broker | The specialist's task | `TASK_STATE_FAILED` | The agent asked the broker for more than its token, grant or card allows; an agent defect, not something the user can fix |

An `AUTH_REQUIRED` status message has a text part for the user and a data part `{"authRequired": {"reason": <refusal>, ...}}` with the fields in the table, so the client-agent and the backend act on the reason without parsing text. The state never authorizes anything by itself (A2A §7.6.4, draft): what resumes the work is a stored approval or grant, checked again by the exchange route or the broker.

At turn start, the backend mints the client-agent's own token directly (`depth` 0, `act.sub` = the client-agent, the run's full scope, bindings and ceiling). No exchange is needed, because the backend is the issuer.

`depth` counts exchanges away from the client-agent, so `MAX_ORCHESTRATION_DEPTH=1` means the client-agent may dispatch and nobody else may. This differs from the `MAX_ORCHESTRATION_DEPTH` of [Hierarchical Orchestration](../design/hierarchical-orchestration.md) §5.2, which counts the call chain (`len(call_chain) + 1`). When that design is approved, the two settings should become one, with this ADR's meaning.

**The number of dispatches is not limited by this design.** `depth` bounds how deeply orchestrators nest, not how many calls a run makes: the client-agent may dispatch any number of times, to any agents, in any order, and each dispatch is one exchange at depth 1. How many steps a turn may take is the orchestrator's own limit (today the client-agent's `MAX_LLM_TURNS`). Each exchange writes a `token_exchanged` audit row (step 9), so a run's calls can always be counted and traced afterwards.

### 6.1 Workload identity until mTLS

This is the interim for [ADR-005][adr-005] §2.5. It follows the OAuth client-credentials pattern (RFC 6749 §4.4) with `private_key_jwt` client authentication (RFC 7523 §2.2, OIDC Core §9), the asymmetric method that RFC 9700 §2.5 recommends, and it issues a token shaped like a SPIFFE JWT-SVID, so it can be retired when mTLS is enforced without changing the routes.

**Provisioning.** The deploy step that discovers agents (`make generate` in compose, the manifests in Kubernetes) creates one ES256 keypair per workload (each agent, the client-agent, each viewer service), once: a workload that already has a key keeps it, so `make generate`, which runs on every `make up`, never replaces one. In Compose the keys live in `platform/.workload-keys/` (`<workload>.pem` and `<workload>.pub.pem`), which is gitignored like `.env`, with each private key at mode 0600. Each private key is mounted only into its own workload, as a Compose secret at `/run/secrets/workload-key.pem`, and never goes into an image or `.env`; in Kubernetes each workload has its own Secret. The public keys go into a file mounted into the backend (`workload_keys.json`, keyed by workload identity ([section 4.4](#44-workload-identities)), with `kid`, `created_at` and an optional `revoked_at`). The same step writes each workload's `WORKLOAD_SPIFFE_ID` into its environment and the agent grants into `agent_grants.json` beside the key file (J-14). It writes each file to a temporary name and renames it into place, so the backend's 5 s check never reads half a file. The operator installs both files, so no workload can register its own key or widen its own grant; this is what ADR-005 §4 requires of any key-based scheme.

**Where a grant's contents come from.** The deploy step copies grants; it never decides them, and it never derives one from a card (J-14, [section 12](#12-options-considered)). The operator writes each agent's entry by hand in a grants source that no agent's directory or image contains. In Compose that is two files at the platform root. `agent-grants.yml` is committed and has an entry for every agent in the tree, so a fresh clone and CI's `platform: up` job register every agent with no extra step. `agent-grants.local.yml` is gitignored and holds a developer's own agents; its entries are added to the committed ones and replace any with the same name. A grant is a permission, not a secret, so committing one exposes nothing, and a change to a committed grant goes through code review like any other change to what an agent may do. In Kubernetes the grants are the deployment's own configuration. The source files are keyed by agent name. `make generate` turns them into `agent_grants.json`, keyed by the workload identity it assigns each agent ([section 3](#3-token-inventory)), and fills in each in-tree agent's `url` from its Compose service (`http://<service>:8000`) unless the entry sets one. It names every discovered agent that has no entry, and that agent can't register (403 `no_grant`, below) until its entry is added. On a developer's own stack the developer is the operator. A new agent's entry looks like this, with the services and tags narrowed to what the agent needs:

```yaml
artifact-debug-agent:
  services:
    - service_type: deeplynx
      actions: [read_artifact, write_artifact]
  accepts_tags: [sensitive]
  requires_approval: []
  orchestrator: false
```

`agent-template`'s `setup_agent.py` prints a starting entry like this for the new agent, built from the card it scaffolds, for the developer to review and add to `agent-grants.local.yml`, or to `agent-grants.yml` when the agent joins the tree. Writing the entry stays a deliberate step: a generated default that copied every card would let any agent widen its own grant again. `setup_agent.py` also checks that the registry name it derives from the agent's name is a valid RFC 1123 name ([section 4.4](#44-workload-identities)), so a bad name fails when the agent is scaffolded, not when it registers.

**An agent kept outside the platform's tree.** An agent in its own repository, or on another host (the template's `docker-compose.net_external.yml`), isn't discovered by `make generate`, so it makes its own key. `setup_agent.py`, and `setup_agent.py --env-only` for an agent that already exists, creates the keypair in the agent's directory (gitignored, the private key at mode 0600) unless one is there already, writes `WORKLOAD_SPIFFE_ID` into the agent's `.env` from the agent's name and the platform's `WORKLOAD_TRUST_DOMAIN`, which it reads from the platform checkout's `.env` as `--env-only` already does for the agent's other settings ([section 4.4](#44-workload-identities)), and mounts the private key at `/run/secrets/workload-key.pem` in the scaffold's compose file. It prints the public key and the starting grant entry. The operator copies the public key to `platform/.workload-keys/<agent>.pub.pem` and the entry, with the agent's `url`, into `agent-grants.local.yml`, then runs `make generate`. The private key never leaves the agent's host, and the agent still can't install its own key or grant.

**Getting a workload token.** The SDK signs a client assertion and sends it to `POST /internal/workload-token` (`grant_type=client_credentials`, `client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer`):

```json
{"alg": "ES256", "typ": "JWT", "kid": "<RFC 7638 thumbprint of the agent key>"}
```

```json
{"iss": "spiffe://<trust-domain>/ns/prometheus/sa/artifact-debug-agent", "sub": "spiffe://<trust-domain>/ns/prometheus/sa/artifact-debug-agent",
 "aud": "https://backend/internal/workload-token", "jti": "ca_91d2e4", "iat": 1791490000, "exp": 1791490120}
```

The backend accepts the assertion when it is signed by the key installed for `sub` (and not revoked), `iss` equals `sub`, `aud` is this route, `exp - iat` ≤ `CLIENT_ASSERTION_MAX_SECONDS` (300 s, a code constant; this caps only the assertion, not the agent token or the workload token), and its `jti` hasn't been seen before within that window (a Valkey `SET NX` with the assertion's remaining lifetime, [Where the backend keeps replay and task records](#where-the-backend-keeps-replay-and-task-records)). It returns a **workload token**: RS256, `typ: workload+jwt`, `iss` = `prometheus-platform`, `sub` = the workload identity, `aud` = the backend's workload identity, `exp` = `iat` + `WORKLOAD_TOKEN_TTL_SECONDS` (900 s, [section 10](#10-lifetimes)), `jti`. The SDK renews it when less than a third of its lifetime is left.

**Using it.** Every `/internal/` route, the agent registry (`/v1/agents`) and the A2A gateway take the workload token as `Authorization: Bearer`. The backend verifies it like the agent token (pinned RS256, `typ: workload+jwt`, `iss`, `aud`, `exp`), also refuses it when the key of its `sub` has `revoked_at` set (an in-memory lookup in the key file, on every request), and uses its `sub` as the caller identity. Registration accepts only the name in the caller's grant (J-14), which closes ADR-005 §1's registration takeover. A caller with no grant gets 403 `no_grant`, a registration whose `agent_name` differs from the grant's gets 403 `name_not_granted`, and one whose card `url` differs from the grant's gets 403 `url_not_granted`; each is logged with the caller's workload identity. The SDK logs the refusal and its code at startup and keeps retrying, so when `make check` reports an agent as unregistered, `make logs SERVICE=<agent>` shows why.

The agent token travels separately, and each hop has exactly one place for it. No hop puts a token in the A2A message (J-15):

| Hop or route | Caller identity | Agent token |
| --- | --- | --- |
| `POST /internal/tokens/exchange` | Workload token in `Authorization: Bearer` | The body's `subject_token` (the caller's own agent token) |
| `POST /a2a/{agent_name}` (gateway, called by an orchestrator) | Workload token in `Authorization: Bearer` | `X-Agent-Token`: the token minted for the target agent |
| Gateway → specialist (the forward to the card URL) | None until PPLT-353, then the backend's certificate (ADR-005 §2.3) | `Authorization: Bearer`: the same token, moved there by the gateway |
| Backend → client-agent (the turn's A2A request) | None until PPLT-353, then the backend's certificate | `Authorization: Bearer`: the client-agent's own token, minted at turn start or for a resumed turn |
| `POST /internal/credentials/issue` and every other `/internal/` or agent-facing backend route (interactions, agent state) | Workload token in `Authorization: Bearer` | `X-Agent-Token` |
| `POST /internal/workload-token` | None (it takes the client assertion) | None |
| `/v1/agents` (registry) | Workload token in `Authorization: Bearer` | None |

A route that finds the agent token anywhere else ignores it and refuses the call as if it were missing.

**The gateway.** `POST /a2a/{agent_name}` is the only way an orchestrator reaches another agent (ADR-005 §2.3). For each request it checks, in order, and the first failure decides:

1. The workload token is valid. Else 401 `invalid_client`.
2. `X-Agent-Token` passes [section 7](#7-validation-rules) as the target itself would check it: the target's workload identity, taken from its grant, is in `aud` and equals `act.sub`. Else 401 `invalid_token`.
3. The caller's workload identity equals the token's `client_id`, the orchestrator that obtained the token through the exchange. A token can only be forwarded by the agent that asked for it, so an agent that comes to hold another agent's token can't use the gateway to reach that agent with it. Else 401 `invalid_client`.
4. The run is `active` and the token's lineage isn't revoked. Else 403 `run_inactive`.
5. The request matches the token. The gateway forwards only `SendMessage`, `SendStreamingMessage`, `GetTask`, `CancelTask` and `SubscribeToTask`; the platform uses no other operation across agents. A token without `task_id` is forwarded only for a `SendMessage` or `SendStreamingMessage` with no `taskId`, which starts a new task. A continue token is forwarded only for a request about its own task: a message whose `taskId` equals `task_id`, or a `GetTask`, `CancelTask` or `SubscribeToTask` whose task ID does. A token with `call` must also pass [section 6](#6-the-exchange-route) step 8's checks. Else 403 `call_mismatch`.
6. The token hasn't been forwarded before. The gateway forwards each agent token at most once, recorded by `jti` in Valkey until the token expires ([below](#where-the-backend-keeps-replay-and-task-records)), so every request to an agent needs its own exchange. Else 403 `call_consumed`.

The gateway then drops every credential header the caller sent (`Authorization`, `X-Agent-Token`, `Cookie`), sets `Authorization: Bearer <agent token>`, and forwards the request to the `url` in the target's grant, which registration has already checked the card against. It doesn't follow redirects: a 3xx from the agent is answered with 502, so neither the request nor its `Authorization` header goes to another address. Agents no longer register `static_headers`, and no shared secret is added. On the first response that names a task, the gateway records the task binding that a continue needs ([section 6](#resuming-a-paused-task)). Its own refusals happen before the target sees anything; [section 6](#refusals-and-a2a-task-states) lists how each one reaches the client-agent.

**The receiving agent.** This check replaces `AGENT_SECRET`'s `BearerTokenMiddleware` in the SDK. On every A2A request, before it reads the JSON-RPC body, the agent requires `Authorization: Bearer` and verifies the token against [section 7](#7-validation-rules) with its own `WORKLOAD_SPIFFE_ID` as the expected audience. A missing or invalid token gets HTTP 401 with `WWW-Authenticate: Bearer`, plus `error="invalid_token"` when a token was present (RFC 6750 §3). That header is the challenge information that A2A §7.4 asks a server to send with an authentication error. A valid token's `sub`, `workflow_id` and `conversation_id` become the request's identity, which the task-ownership checks use (J-16). The agent card and `/healthz` stay readable without a token: the card holds no secret, and the health endpoint returns no data (ADR-005 §2.3). Until PPLT-353 an agent can't tell that a request came from the backend rather than from another workload holding a copy of its token. The token's single audience and its short life limit what such a copy can do ([section 5.4](#54-how-this-adr-meets-a2a-763)), and the mTLS certificate closes it.

**Keeping the key file current.** The backend does not read the key file once at start, the way `Settings` is read today. It holds the keys in a `WorkloadKeyStore`: an immutable map of the parsed file that both the workload-token route and every workload-token check read. On the request path, at most every 5 s, the store compares the file's modification time and content hash with the copy it holds and, on a change, parses the new file and swaps the whole map in one assignment, so a request sees either the old keys or the new ones, never a mix. A content check is used instead of a file-system watcher because Kubernetes updates mounted Secrets by swapping a symlink, which watchers often miss. If the file is missing or doesn't parse, the store holds no keys and every workload token is refused (it never keeps trusting the last keys it had), and the backend logs the error.

**Revocation and rotation.** Setting `revoked_at` on a key takes effect within the store's 5 s check: from then on, new assertions and every workload token of that workload are refused. A workload that can't present a workload token can't reach the exchange route, the broker, the gateway or any other backend route, so its agent tokens become useless at the backend at the same moment; they don't need to be revoked separately, and they expire within their lifetime. Rotation installs the new public key, restarts the workload with the new private key, then revokes the old key.

**When mTLS lands.** PPLT-353 makes the certificate the caller identity. `/internal/workload-token` and the key file are then removed, and the checks "caller identity = `act.sub`" and, at the gateway, "caller identity = `client_id`" stay as written. The grant file stays: it holds permissions, not keys. Agents then also accept A2A requests only from the backend's certificate (ADR-005 §2.3).

**What it doesn't give.** The workload token and the agent token are still bearer tokens. A workload whose container is compromised can use and refresh its own tokens until its lineage or key is revoked. Only sender-constrained tokens close that (`cnf.x5t#S256`, RFC 8705, PPLT-356).

#### Where the backend keeps replay and task records

The backend runs with any number of workers (`BACKEND_WORKERS`), and the exchange and the forward of one call can land on different workers, so every record that the exchange route and the gateway rely on lives in Valkey, never in a worker's memory:

| Record | Valkey key | Written | Kept |
| --- | --- | --- | --- |
| Client-assertion `jti` ([Getting a workload token](#61-workload-identity-until-mtls)) | `wl:assertion:{jti}` | `SET NX` on each assertion | The assertion's remaining lifetime, at most 300 s |
| Forwarded agent token (gateway check 6) | `gw:fwd:{jti}` | `SET NX` before the forward | Until the token's `exp`, at most 900 s |
| Used approval ([section 6](#6-the-exchange-route) step 8) | field `approval:{approval_id}` of the run's gateway record `gw:run:{workflow_id}`, holding the `call_id` it released | `HSETNX` before the forward; `HDEL` if the request was never sent | As long as the run |
| Task binding ([Resuming a paused task](#resuming-a-paused-task)) | field `task:{target}:{task_id}` of `gw:run:{workflow_id}` | `HSETNX` on the first response that names the task | As long as the run |

The two per-run records share one hash so that their lifetime follows the run's. A human approval can move `not_after` later ([section 10](#10-lifetimes)), and a TTL fixed when a record was written would then expire it while the run continues: a lost used-approval record would let the approval release its call again, and a lost binding would refuse every continue with `unknown_task`. So `gw:run:{workflow_id}` expires at the run's current `not_after`, and the transaction that extends the run moves that expiry (`EXPIREAT`) in the same step. Revoking a run leaves the hash in place until it expires, since a revoked run already refuses every exchange.

Losing a record weakens a different guarantee in each case: a lost assertion `jti` reopens replay of that assertion for at most 300 s, a lost forwarded `jti` lets one token be forwarded again for at most 900 s, and a lost used approval lets one approval release a call again for the rest of the run. So the Valkey instance that holds these keys runs with persistence (append-only file) and `maxmemory-policy noeviction`, so memory pressure fails a write instead of dropping a record. When a write or read of any of these records fails, or Valkey can't be reached, the backend refuses the request (503) instead of continuing without the record.

## 7. Validation rules

Every verifier applies this profile: the SDK agent verifier (`prometheus_api.agent.identity`), the backend's agent-facing routes (the successor of `identity.verify_user_token`), the A2A gateway and the broker. Anything that fails gets 401; an agent's 401 also carries `WWW-Authenticate: Bearer` ([section 6.1](#61-workload-identity-until-mtls)).

| Check | Rule |
| --- | --- |
| Algorithm | The allow-list is `RS256`, pinned in code. The header's `alg` is never trusted. |
| Key | Chosen by `kid` from the configured `JWKS_URL` (or the configured public key). The verifier never follows `jku`, `x5u` or an embedded `jwk` header. |
| `typ` | Must be `at+jwt`. |
| `iss` | Exact match to `USER_IDENTITY_ISS`. |
| `aud` | Must contain the verifier's own workload identity ([section 4.4](#44-workload-identities)). An agent reads its ID from `WORKLOAD_SPIFFE_ID` and never derives it from its registry name or its card. The gateway checks for the target's ID, taken from the target's grant. |
| `exp`, `iat` | Both required. Leeway at most 60 s. `exp - iat` ≤ `AGENT_TOKEN_MAX_SECONDS` (900 s, [section 10](#10-lifetimes)), so a token minted with a wrong lifetime is refused even if the backend's configuration check were bypassed. |
| Required claims | `sub`, `jti`, `orig_jti`, `act.sub`, `workflow_id`, `conversation_id`, `depth`, `tag_ceiling`. `scope` and `tag_ceiling` must be present and may be empty. `bindings` is required when `scope` names a bindable service, `call` when `approval_refs` is present, and `task_id` on a continue token. |
| Actor | An agent requires `act.sub` = its own ID, and the gateway requires `act.sub` = the target's ID. The backend and the broker require `act.sub` = the caller's workload identity ([section 6.1](#61-workload-identity-until-mtls)). Nested `act` entries are never used for a decision. |
| Run | The backend and the broker also require the run record to be `active` and the token's `orig_jti` not to be revoked. Agents don't check either; they have no access to them. |

Logs carry `jti`, `sub`, `act.sub` and `workflow_id`, never the token.

The interim workload token ([section 6.1](#61-workload-identity-until-mtls)) has its own profile, applied by the backend only:

| Check | Workload token rule |
| --- | --- |
| Algorithm, key | As for the agent token: `RS256` pinned, `kid` from the backend's own JWKS |
| `typ` | Must be `workload+jwt` |
| `iss`, `aud` | `iss` = `USER_IDENTITY_ISS`; `aud` contains the backend's workload identity |
| `exp`, `iat` | Both required, leeway at most 60 s, `exp - iat` ≤ `WORKLOAD_TOKEN_TTL_SECONDS` (900 s, a code constant, [section 10](#10-lifetimes)). Separate from the agent token's `AGENT_TOKEN_MAX_SECONDS` |
| Required claims | `sub` (a workload identity), `jti` |
| Key | The key of `sub` is present in the `WorkloadKeyStore` and has no `revoked_at` |

Several of these checks are not options of any JWT library and need code after decoding: `typ`, the lifetime bound, the actor match, the key-store lookup, and the run and lineage lookups. Both profiles go through one shared helper, `prometheus_api.agent.identity.verify_platform_token(token, *, profile, expected_audience)`, where `profile` is `agent` or `workload` and selects the expected `typ` and the claim set; it runs the library decode, then the profile's checks. The backend adds the run, lineage, caller and key-store checks on top. Because both profiles share the decode, the algorithm pin and the leeway, a fix to either lands in both. A verifier in another language ports that helper's tests along with its logic.

Library settings that this profile depends on:

- PyJWT: pass `algorithms=["RS256"]`, `issuer`, `audience` and `options={"require": [...]}`, and check `typ` from `get_unverified_header` before decoding. Use `PyJWKClient(jwks_url, lifespan=300)` and leave `cache_keys` at its default `False`. With `cache_keys=True`, a key removed from the JWKS after a compromise stays trusted until the process restarts.
- A verifier in any other language or library sets the allowed algorithms and the expected `typ` explicitly, because many libraries accept any of either by default, and keeps `sub` and `act` under their own names (turning off any claim renaming the library does). It ports the tests of `verify_platform_token` with its logic.

### 7.1 Task access

An agent that accepts a token has authenticated the caller. J-16 decides which tasks that caller may see. A2A §13.1 requires an authorization check on every operation, results scoped to the caller even when the request names no `contextId`, and the check made "before any database queries or operations that could leak information about the existence of resources outside the caller's authorization scope". Every agent applies these rules, the client-agent included:

| Operation | Check |
| --- | --- |
| `SendMessage` or `SendStreamingMessage` that starts a task (no `taskId`) | The message's `contextId`, when present, equals the token's `conversation_id`; when absent, the agent uses `conversation_id`. Else JSON-RPC `-32602` (`InvalidParamsError`), and no task is created. The agent stores the owner (`sub`, `workflow_id`, `conversation_id`) in the same write that creates the task |
| `SendMessage` or `SendStreamingMessage` to an existing task | The task's owner `sub` equals the token's `sub`, and the message's `contextId`, when present, equals the token's `conversation_id`. Else `TaskNotFoundError` (`-32001`) |
| `GetTask`, `CancelTask`, `SubscribeToTask` | The task's owner `sub` equals the token's `sub`. Else `TaskNotFoundError` |
| `CreateTaskPushNotificationConfig`, `GetTaskPushNotificationConfig`, `ListTaskPushNotificationConfigs`, `DeleteTaskPushNotificationConfig` | As for `GetTask`, on the task the config belongs to. The gateway doesn't forward these ([section 6.1](#61-workload-identity-until-mtls)), but an agent still checks them |
| `ListTasks` | Returns only tasks whose owner `sub` is the token's `sub`. A `contextId` filter in the request narrows that set; it never replaces the owner filter |

**The check is made by the lookup itself.** The task store keys every task by its owner as well as its ID (for example `a2a:task:{sub}:{task_id}` in place of today's `a2a:task:{task_id}`, with a per-owner index for `ListTasks`), so the agent never reads a record and then decides whether to show it. A lookup with another user's `sub` finds nothing, which is why the answer for another user's task is the same `TaskNotFoundError` as for a missing one: A2A defines that error as "the task ID does not exist or is not accessible". A task with no recorded owner is treated as missing.

**What is recorded, and why `workflow_id` isn't checked.** The owner record keeps `workflow_id` and `conversation_id` for audit and for the `contextId` check. Only `sub` decides access, so the client-agent's turn task can still be resumed by the same user when its run has ended and the answer arrives in a new run (the backend → client-agent hop, [section 6](#resuming-a-paused-task)). A specialist's task can't outlive its run that way, because the gateway forwards a continue only against a task binding of the same run.

**The gateway is a second layer.** Through the gateway, a request about an existing task needs a continue token, and a continue token is minted only against a task binding in the caller's run, which has one `sub`. So the gateway never forwards one user's request about another user's task, whatever the agent's own store does. The agent's check still matters for a copy of a token presented to the agent without the gateway, and for `ListTasks`, which the gateway doesn't forward.

### 7.2 Agents not built on the Prometheus SDK

Every agent in the repository subclasses `PrometheusAgent`, and the SDK implements everything in this section, [section 6.1](#61-workload-identity-until-mtls) and [section 7.1](#71-task-access). An agent built another way, such as a third-party agent ([`IDENTITY_KEY_MANAGEMENT.md`](../../../sdk/docs/agent/IDENTITY_KEY_MANAGEMENT.md)), gets a grant only if its operator attests that it meets this **minimum verification profile**. The platform can't inspect an external agent's code, so the attestation and the grant are the operator's decision, and the grant can be narrower than the agent's card:

1. **Card.** Serves an A2A v1.0 card that declares the platform's scheme and requirement as in [section 5.3](#53-what-the-agent-card-declares).
2. **Inbound token.** Reads the agent token only from `Authorization: Bearer`, and verifies it with every check of the agent profile above. That includes `RS256` pinned in code, keys from `JWKS_URL` cached for at most 300 s with no `jku`, `x5u` or `jwk` header followed, `typ: at+jwt`, `aud` containing its own `WORKLOAD_SPIFFE_ID`, `act.sub` equal to it, at most 60 s of leeway and `exp - iat` ≤ 900 s.
3. **Refusal.** Answers a missing or invalid token with HTTP 401 and `WWW-Authenticate: Bearer` before it reads the JSON-RPC body.
4. **Task access.** Applies [section 7.1](#71-task-access).
5. **No pass-through.** Never puts a platform token in an A2A message, an artifact, a log or a call to anyone other than the backend. It gets tokens for other agents only through the exchange route, and only if its grant makes it an orchestrator.
6. **Backend calls.** Authenticates to the backend with its own workload identity ([section 6.1](#61-workload-identity-until-mtls), then mTLS) and sends its agent token in `X-Agent-Token`.

Conformance is shown with the same test cases as the SDK. PPLT-31 publishes `verify_platform_token`'s cases as data fixtures (token, expected audience, expected result), so an implementation in any language can run them, and the operator checks the result before installing the grant.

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

**Interface.** The PDP is one function. Every PEP calls it with the same three inputs and gets the same result type back:

```python
@dataclass(frozen=True)
class Principal:
    user_id: UUID | None          # users.id (J-9); None for a platform service acting for no user
    agent: str | None             # the acting agent's workload identity (act.sub) on a delegated call, else None
    workload: str | None          # the calling workload's identity (J-12), for delegated and service calls
    workflow_id: str | None       # the run, on a delegated call
    tag_ceiling: frozenset[str] | None  # the agent token's ceiling on a delegated call; it can only narrow

@dataclass(frozen=True)
class ResourceRef:                 # named apart from app.db.models.Resource, the RBAC resource-type row
    type: str                     # "workflow", "artifact", "agent", "credential", "tag", ...
    id: str | None                # the object, when the action is on one object
    project_id: UUID | None       # the Prometheus project it belongs to, taken from the route's path
    organization_id: UUID | None  # the organization, for organization-scoped resources
    tags: frozenset[str] = frozenset()  # the content's tags, for reads and model calls

@dataclass(frozen=True)
class Decision:
    allowed: bool
    rule: str                     # stable ID of the rule that decided, e.g. "rbac.project_permission"
    reason: Reason                # why, in terms a PEP can map: not_member, missing_permission,
                                  # agent_not_granted, tag_not_eligible, eligibility_stale, run_inactive, ...

def decide(principal: Principal, action: str, resource: ResourceRef, *, pep: str) -> Decision: ...
```

- **Inputs.** `action` is the verb of ADR-008's `(resource, action)` pairs, for example `create` on a `workflow` or `invoke` on an `agent`. `pep` names the enforcement point that asks (a route, `exchange`, `broker`, `artifact_read`, `model_call`), for audit. The principal carries the acting agent on every delegated call, so the PDP can apply section 1.3's rule that effective access is the agent's grant ∩ the user's rights ∩ policy. A user's rights alone never decide a delegated call. The PDP loads roles, memberships, tag eligibility and the run record itself, from current platform records. A PEP never passes them in, and a token never carries them (J-5).
- **Output.** Allow or deny, the rule that decided, and a reason. The PEP turns the reason into its own response. ADR-008's routes answer `not_member` with 404 and `missing_permission` with 403, and the exchange route answers 403 `forbidden` with the rule. The PDP itself knows nothing about HTTP.
- **Failure.** When a record the PDP needs is missing, older than its IdP's freshness limit ([section 9.3](#93-idp-mapping-and-freshness)), or can't be read, the answer is deny (PPLT-34 P7), never an exception that a PEP could catch and ignore.
- **Tag ceilings.** The exchange route narrows a `tag_ceiling` (section 6 step 7) by asking the same function about each tag (`read` on a `tag` resource), so tag eligibility has one rule set, not a second interface.
- **Caching and audit.** A result may be reused within one request, never across requests, so a role or eligibility change applies from the next request (ADR-008 §4). The PDP writes an audit record for every denial, with the user, the acting agent, the resource, the action, the rule and the PEP.

**Who calls it.** Every PEP calls `decide()`, and no PEP makes an allow decision of its own from roles, groups or tags:

- each of [ADR-008](0008-enforce-route-permissions.md)'s route declarations (`require()`, `delegated()`, `service()`, `sys_admin()`), which gather the principal, the action and the resource from the request and enforce the answer;
- the exchange route, for `invoke` on the target agent and for the tag ceiling ([section 6](#6-the-exchange-route) step 7);
- the credential broker, before it reads a stored secret;
- the artifact and RAG read paths, model calls and message publication, for content with tags ([section 9.2](#92-what-bindings-and-tag_ceiling-mean)).

Agents and the A2A gateway are not PDPs. A specialist decides nothing about roles: it enforces the token it was given and task ownership ([section 7.1](#71-task-access)), which are checks on facts, not policy.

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
| Scope | None | The whole workflow's `scope[]` | The agent's operator-held grant ∩ its card ∩ the run ∩ the parent |
| Where the token travels | `message.metadata.userToken`, so it is stored in `Task.history` and returned by GetTask | Not specified | HTTP headers only, never in an A2A message (J-15) |
| Who can read a task | Any holder of `AGENT_SECRET`, for any user's task | Not addressed | Only the user who owns it, checked before the task store is read (J-16) |
| Lifetime | 2 h | Up to 8 h, not renewable | 10 min; the run lives server-side, extended by approval |
| Revocation | None for this token | `jti` revocation list checked by the registry | The run record; the exchange route and broker refuse at once |
| Replay by a compromised or prompt-injected agent | At every agent and backend route, as the user, for 2 h | At every agent and the broker, with all workflow scope, for up to 8 h | A copy taken by another agent or from a log: only by its holder's audience, and it dies within 10 minutes, because only the holder can refresh it. The holder itself, if compromised: its own scope until its lineage, key or run is revoked |
| Which agent is asking | The `agent` field in the body, behind a shared `AGENT_SECRET` | The same | `act.sub`, which must equal the caller's own workload identity (a per-agent key now, the mTLS certificate after PPLT-353) |
| Orchestrator-only calls | Not enforced | An `orchestrator_only` claim, which any holder can present | Only the exchange route mints tokens for another agent, only for orchestrators, within the depth cap; ADR-005 §2.3 limits who can call agents |
| Authorization data | None | Roles, projects and ceiling frozen in the token | Run facts in the token; decisions made live by the PDP |
| Audit | `sub` | `sub`, `jti`, `workflow_id` | `sub`, the `act` chain, `jti` per node, `workflow_id`, so every broker issue traces to one node of the run |
| Sub-orchestrators | Pass-through, unbounded | Ruled out | Supported, with nested `act` and a depth cap (1 for now) |
| Build cost | — | WST claims and a revocation list | An exchange route, a workload-token route with per-agent keys, the grant file, a mint per A2A request in the client-agent, the gateway checks, SDK refresh, new validation, and an owner-keyed task store |

## 12. Options considered

**A. The WST in the chain (ADR-001 as written).** One token per workflow, passed unchanged to every agent. It needs the least new code. Rejected because every agent holds a token that works everywhere for the whole run, so one compromised agent, or a tool that leaks a token into a log, exposes every service in the run for hours. A token that is valid at every agent is exactly the pass-through that the MCP authorization spec and RFC 8693 rule out. It also gives the broker no way to tell which agent is asking.

**B. Per-agent tokens with a platform-held run record (chosen).** Described in this ADR. It costs one backend route, one mint per dispatch, and a refresh in the SDK. It delivers ADR-003's double bound in the token itself and not only in broker logic, and gives every audit row a node-level actor.

**B, phased.** Add `jti`, `typ` and `act` to today's per-turn token first, with a per-agent `aud` if that's cheap, and add the exchange route with the mTLS rollout (PPLT-347). Not chosen as the target, because the phase-1 token would still be valid at the backend for every agent of the turn. PPLT-31 may still use it as a build step; see [section 16](#16-migration-and-code-gaps-input-for-pplt-31).

**Interim agent authentication.** Keeping the shared `AGENT_SECRET` was rejected because the backend can't tell agents apart, so any agent could present another's stolen token (RFC 6749 §2 gives every client its own credentials). A per-agent random secret sent on every call was rejected because a long-lived bearer credential then crosses the wire on every request (RFC 6749 §4.4 keeps it at the token endpoint). The same flow authenticated by a per-agent shared secret instead of a key was close; it was not chosen because RFC 9700 §2.5 recommends asymmetric client authentication, and a key lets the backend hold only public material.

**The agent's permissions from its own card.** The first version of this ADR took an agent's services, accepted tags and orchestrator flag from the card it registers. Rejected, because an agent writes its own card, so any agent could widen its own scope or make itself an orchestrator by re-registering. Signing cards (A2A §8.4) was considered as the fix and not chosen: a signature proves who wrote the card, not that the operator allowed what it asks for, so an operator-held record is needed either way (J-14).

**The agent token in the A2A message.** The first version also carried the agent token in `message.metadata.agentToken`. Rejected because A2A servers store messages in `Task.history` and return them from GetTask, so every token would sit in the task store for the store's 24 h retention and be readable by anyone who can read the task. A2A also handles identity at the protocol layer, not within A2A semantics (§7, J-15).

**A transition release that still accepts `userToken` and `AGENT_SECRET`.** The first version let the SDK read `userToken` for one release. On the card this would be a second `securityRequirements` entry, OR'd with the first, that names the shared secret. Rejected for two reasons. While any agent accepts the shared secret, any holder of it can list a specialist's tasks and read other users' tokens from `Task.history` (the exposure in [section 16](#16-migration-and-code-gaps-input-for-pplt-31)). And A2A has no `deprecated` flag for a scheme, so a card can't tell clients the entry is going away. The cost is one coordinated release ([section 13](#13-consequences)).

**ADR-005's logical workload IDs** (`spiffe://prometheus/agent/<name>`). Rejected because Istio issues only `ns/<ns>/sa/<sa>` IDs, and because the path carried a role (`/orchestrator/`) that a component could act on ([section 4.4](#44-workload-identities)).

**Single use only for approval-bound tokens.** The gateway could have consumed only tokens that carry `call`. Not chosen, because a plain dispatch token could then start any number of tasks at its agent for 10 minutes. Making every forwarded token single-use costs one exchange per A2A request ([section 6.1](#61-workload-identity-until-mtls)).

**Scope narrowed to the dispatched skill.** Deferred, not rejected: it needs a per-skill `services` declaration that grants and cards don't have yet ([section 4.3](#43-scope-format), Q-5).

**The run record as a signed JWT.** Keeping the WST as a JWT held by the client-agent was considered. Rejected because a signed token can be neither revoked nor extended in place, and both operations matter for a run. The client-agent gets what it needs from its own agent token and the `workflow_id`.

## 13. Consequences

### Positive

- A copied agent token works only for its own holder, for its own services, and for at most its remaining minutes: another agent or a log reader can't present it to the backend or refresh it.
- The backend knows which agent is asking, from that agent's own key, before mTLS exists.
- Revoking a run, a session or a user stops new credentials at once, with no revocation list to distribute.
- Long runs no longer need long tokens: a human approval extends the run, and tokens stay short.
- Hierarchical orchestration needs no new token design: once the Hierarchical Orchestration design's `MAX_ORCHESTRATION_DEPTH` counts as this ADR's does ([section 6](#6-the-exchange-route)), raising that one setting switches it on.
- Membership and EC/CUI eligibility changes take effect at the next check, as PPLT-34 requires.
- No platform token is stored in task history or returned by any A2A operation.
- One user can't see, resume or cancel another user's tasks at any agent, and can't learn whether they exist.
- An agent can't widen what it may do by changing its card; only the operator's grant can.
- Agent cards declare their authentication in A2A v1.0 form, so a standard A2A client knows what to send.

### Negative

- Every dispatch costs one backend call to mint a token, and long tool calls cost a refresh every few minutes.
- The backend, the client-agent and the SDK all change in one coordinated release, plus a base-image bump for every agent. There is no transition release: an agent still on the old base image is refused with 401 until it is rebuilt.
- Every A2A request through the gateway costs one exchange, because the gateway forwards each token once. That includes reconnecting a `SubscribeToTask` stream.
- When a skill that needs approval pauses for more input, the user approves the completed parameters again before the call resumes ([section 6](#6-the-exchange-route) step 8).
- The operator keeps a grant per agent, and a new agent can't register until its grant is installed (403 `no_grant`). The in-tree agents' grants are committed, so that step falls only on a new agent: one hand-written entry, plus, for an agent kept outside the tree, copying its public key to the platform ([section 6.1](#61-workload-identity-until-mtls)).
- Outside development every internal hop needs TLS, from the mesh or a proxy, where Compose uses plain HTTP today ([section 5.4](#54-how-this-adr-meets-a2a-763)).
- The single-use records and task bindings make Valkey's persistence and `noeviction` policy part of the security design ([section 6.1](#where-the-backend-keeps-replay-and-task-records)).
- The task store is re-keyed by owner, and the cut-over deletes every task stored before it (`a2a:task:*`): those tasks have no owner, and their `Task.history` holds the users' old `userToken`s, which would otherwise stay in Valkey for the store's 24 h retention. A task in progress at the cut-over is lost, and the user sends the request again.
- An agent not built on the SDK is trusted to meet [section 7.2](#72-agents-not-built-on-the-prometheus-sdk) on its operator's word, because the platform can't inspect its code.
- A compromised agent can keep using and refreshing its own tokens until its lineage, key or run is revoked, because they are bearer tokens. Certificate binding (PPLT-356) closes that.
- Per-agent keypairs are new deploy work until mTLS replaces them: generating them, mounting them, installing the public-key file, and rotating them.
- `sub` moves from the username to a UUID, which migrates Vault paths and every `user_id` column that holds a username.
- The PDP module becomes a dependency of every agent-facing route.

### Follow-on work

- Once this ADR is accepted, [Credential Plane](../design/credential-plane.md) closes its "Decisions needed" row 1, changes its WST section to the run record, and drops the `agent` field from the issue request. [User Proof Chain](../design/user-proof-chain.md) closes D-6.
- The ADR-001 owner applies [section 14](#14-proposed-amendments-to-adr-001) on Confluence. The PPLT-34 page marks CONFLICT-1 and CONFLICT-4 as resolved here.
- Other documents this ADR needs changed, listed here and not edited by it:
  - [ADR-005][adr-005] §2.1 replaces its logical IDs with [section 4.4](#44-workload-identities)'s form, and §2.2 binds a registration to the name in the agent's grant.
  - [Credential Plane](../design/credential-plane.md) takes an agent's declared services as bounded by its grant (J-14), and pauses on `grant_required` with `TASK_STATE_AUTH_REQUIRED` instead of `INPUT_REQUIRED` ([section 6](#refusals-and-a2a-task-states), A2A §7.6.1).
  - [`IDENTITY_KEY_MANAGEMENT.md`](../../../sdk/docs/agent/IDENTITY_KEY_MANAGEMENT.md) and [`MULTI_USER.md`](../../../sdk/docs/agent/MULTI_USER.md) describe the header path, the per-agent audience and [section 7.2](#72-agents-not-built-on-the-prometheus-sdk)'s profile for third-party agents, in place of the shared `USER_IDENTITY_PUBLIC_KEY` model.
- Documents that describe today's code change in the PPLT-31 release that changes the code, not before:
  - `platform/CLAUDE.md` and the [multi-user setup guide](../docs/dev-docs/multi-user-setup.md) stop describing `AGENT_SECRET` as the agent bearer and `userToken` as the identity path.
  - [`backend/CONTRACT.md`](../../backend/CONTRACT.md) describes the registry routes' workload-token authentication in place of the `AGENT_SECRET` bearer.
  - [`agent-template/`](../../../agent-template/README.md) (its `README.md`, `TUTORIAL.md`, `setup_agent.py`, and the scaffold's `docker-compose.yml`, `.env.example` and `agent_card.json`) and [`adding-agents.md`](../docs/dev-docs/adding-agents.md) replace `AGENT_SECRET` and `static_headers` with the grant entry a new agent needs ([section 6.1](#61-workload-identity-until-mtls)), the header token path, and the card's `securitySchemes` and Prometheus `services` field ([section 5.3](#53-what-the-agent-card-declares)).
  - The hackathon knowledge base ([`hackathon/.claude/skills/how/references/`](../../../hackathon/.claude/skills/how/references/checks.md), among them `checks.md`, `run-and-register.md`, `troubleshooting.md`, `environment.md` and `glossary.md`) stops describing `AGENT_SECRET`, `userToken` and `static_headers` as current, and re-dates its "Facts as of" headers.

## 14. Proposed amendments to ADR-001

| Section | Proposed text |
| --- | --- |
| §4.2.3 | "The hub's identity token carries identity claims only. Platform roles, project memberships and tag eligibility are platform records, mapped per IdP and decided live by the platform PDP (ADR-007 §9). They are not copied into delegated tokens." |
| §4.3.1 | "The WST is a run record held by the platform, not a bearer token. Agents receive per-agent tokens derived from it (ADR-007). The user's original tokens are never passed to agents." Replace the claim list with a reference to ADR-007 §4. |
| §4.3.2 | "Only orchestrators (agents whose operator-held grant marks them as orchestrators) obtain tokens for other agents, through the platform's exchange route, up to `MAX_ORCHESTRATION_DEPTH` (1 until Hierarchical Orchestration is approved). Each child token names its actor chain and never has a wider scope than its parent." Drop the `orchestrator_only` claim. |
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
| Q-5 | Should an agent token's scope narrow to the dispatched skill? It would need a per-skill `services` declaration in the card and the grant, which [Credential Plane](../design/credential-plane.md) doesn't define yet. The recommendation is to leave it until after the MVP and keep per-agent scope ([section 4.3](#43-scope-format)). | Credential Plane owner, with PPLT-31 |
| Q-6 | The trust domain for each installation ([section 4.4](#44-workload-identities)). It must be unique, so not Istio's default `cluster.local`; a subdomain of a domain INL owns is the suggestion. It is decided with the CA and mesh choice of ADR-005 D-1 and D-2. | PPLT-348 owner |

## 16. Migration and code gaps (input for PPLT-31)

These are the places in today's code that this ADR changes. They are listed for PPLT-31's plan; this ADR changes no code.

**The exposure until PPLT-31 ships.** Today every agent accepts one shared bearer, `AGENT_SECRET`, and the user's identity token rides in `message.metadata.userToken`. The SDK's `build_initial_task` (`sdk/prometheus_api/agent/events.py`) copies the incoming message into `Task.history`, and `RedisTaskStore` keeps it for 24 h by default. `RedisTaskStore.get` and `list` ignore their `context` argument and record no owner, and the SDK serves them through a2a-sdk's `DefaultRequestHandler`. So any caller holding `AGENT_SECRET` can `ListTasks` at a specialist and read other users' tokens from `Task.history` with `GetTask`. Each token is accepted at every agent and at the backend until it expires (`USER_IDENTITY_TTL`, 7200 s). Because this ADR changes no code, that stays true until the rows below on the token's path, the inbound check and the task store ship together.


| Area | Today | Change |
| --- | --- | --- |
| Minting | [`backend/app/identity.py`](../../backend/app/identity.py) `_mint_with_key`: `sub` = username, shared `aud`, no `typ`, `jti` or `act`, TTL 7200 s | Mint agent tokens per [section 4.2](#42-the-agent-token); add the run record and `POST /internal/tokens/exchange` |
| Backend verification | `identity.verify_user_token` requires `sub`, `exp`, `iat`, `iss`, `aud` only | Apply [section 7](#7-validation-rules), plus the run-record check |
| SDK verification | [`sdk/prometheus_api/agent/identity.py`](../../../sdk/prometheus_api/agent/identity.py): `PyJWKClient(cache_keys=True, lifespan=3600)`, shared `aud`; the token is read from `message.metadata.userToken` | `cache_keys` off, `lifespan=300`, `aud` = `WORKLOAD_SPIFFE_ID`, `typ`, `act` and claim checks. Read the token only from `Authorization: Bearer`; stop reading `userToken`, with no transition release (J-15). Publish `verify_platform_token`'s test cases as data fixtures for other languages ([section 7.2](#72-agents-not-built-on-the-prometheus-sdk)). Add a test helper (for example `prometheus_api.testing.mint_agent_token`) that signs agent tokens with a test key and serves the matching JWKS, so an agent's unit tests verify real tokens and need neither the backend nor a switch that turns verification off |
| Pass-through | SDK `identity_metadata()` (`base.py`) and the client-agent's copy into every call's `message.metadata` (`tool_discovery.py`, `call_agent`) forward the raw token | Remove forwarding. The client-agent calls the exchange route for each A2A request and sends the result in `X-Agent-Token`; `message.metadata` keeps only `skillId` and `inputSources`. The SDK refreshes the holder's own token |
| Token in a URL | Upload staging sends `user_token` as a query parameter ([`backend/app/a2a_client.py`](../../backend/app/a2a_client.py), `agents/client-agent/orchestrator/service.py`) | Send it in a header, so it never reaches access logs |
| `kid` | First 16 hex characters of SHA-256 over `n` (`signing_keys.compute_kid`, SDK `_compute_kid`) | Full RFC 7638 thumbprint; keep resolving old `kid` values until the keys that carry them are retired |
| JWKS retention | Retired keys stay published until an admin deletes them ([`routers/jwks.py`](../../backend/app/routers/jwks.py)) | Remove them automatically 960 s after retirement |
| User key | `sub` = `users.username`; Vault paths `secret/data/<resource>/{sub}`; `user_id` columns hold the username | `sub` = `users.id`. Migrate the Vault paths and the columns. `users` already has a UUID `id` and a unique `(provider, external_subject)` pair; PPLT-34 §5.4's account linking can later move that pair to a separate identities table without changing `sub` |
| Broker request | `/internal/credentials/issue` takes `agent` in the body | Take the agent from `act.sub`, checked against the caller's workload identity |
| Agent authentication | One shared `AGENT_SECRET` for the registry, the gateway and `/internal/` ([`routers/agent_registry.py`](../../backend/app/routers/agent_registry.py) `require_agent_secret`) | Per-workload keypairs and `POST /internal/workload-token` ([section 6.1](#61-workload-identity-until-mtls)); `AGENT_SECRET` stays only behind ADR-005 §2.5's dev flag for `/internal/` routes, which the backend honours only with `PROMETHEUS_DEPLOYMENT=development`, and never authenticates an A2A hop |
| Backend → client-agent | [`backend/app/a2a_client.py`](../../backend/app/a2a_client.py) sends `Authorization: Bearer <AGENT_SECRET>` and puts `userToken` in `message.metadata` | `Authorization: Bearer` with the client-agent's own agent token, minted at turn start and again for each resumed turn; no token in the message |
| Agent inbound check | `BearerTokenMiddleware` ([`sdk/prometheus_api/agent/middleware.py`](../../../sdk/prometheus_api/agent/middleware.py)) compares the bearer to `AGENT_SECRET`; `AGENT_SECRET_REQUIRED=false` turns it off | Verify the agent token from `Authorization: Bearer` before the JSON-RPC body is read; 401 with `WWW-Authenticate: Bearer`; bind the verified identity to the request for the task-access checks ([section 6.1](#61-workload-identity-until-mtls)). Remove the shared-secret check and its escape hatch |
| A2A gateway | `POST /a2a/{agent_name}` forwards with the agent's registered `static_headers` (Bearer `AGENT_SECRET`) ([`routers/agent_registry.py`](../../backend/app/routers/agent_registry.py)) | The gateway checks of [section 6.1](#61-workload-identity-until-mtls): `X-Agent-Token` verified for the target, caller = `client_id`, run active, request matches the token, each token forwarded once by `jti`, each approval used for one call (recorded by approval ID). Move the token to `Authorization`, forward only to the `url` in the target's grant without following redirects, record the task binding, and drop `static_headers` from registration. Keep every single-use record and binding in Valkey as [section 6.1](#where-the-backend-keeps-replay-and-task-records) lists, extend `gw:run:{workflow_id}` with the run, and set the Valkey service's persistence and `maxmemory-policy noeviction` |
| Transport | Every internal URL is `http://` in Compose (`REGISTRY_URL`, `CLIENT_AGENT_URL`, `JWKS_URL`, each agent's card URL) | Outside development, HTTPS on every hop that carries a token (A2A §7.1), from the mesh (PPLT-353) or a TLS-terminating proxy; the backend and the SDK refuse to start with an `http://` URL for any of these unless `PROMETHEUS_DEPLOYMENT=development` |
| Agent grants and registration | None. Registration binds a name to whoever registers it first: by `X-Agent-Name` (`AGENT_IDENTITY_SOURCE=trusted-name`) or through the SPIFFE index under Istio ([`backend/app/agent_identity.py`](../../backend/app/agent_identity.py)) | `agent_grants.json`, generated with the workload keys from the operator's grants source (in Compose, the committed `agent-grants.yml` with entries for every in-tree agent, plus a gitignored `agent-grants.local.yml`) and held like the `WorkloadKeyStore` (J-14, [section 6.1](#61-workload-identity-until-mtls)). `make generate` fills in each in-tree agent's `url`, creates missing keypairs in the gitignored `platform/.workload-keys/` and keeps existing ones, and names the discovered agents that have no entry. `setup_agent.py` prints a starting entry for a new agent and, for an agent outside the tree, creates its keypair and `WORKLOAD_SPIFFE_ID`. Registration takes the caller's workload identity and accepts only its grant's `agent_name` and `url`, else 403 `no_grant`, `name_not_granted` or `url_not_granted`. The `trusted-name` mode and the first-come SPIFFE index are retired. When a card declares more than its grant, log a warning and return the ignored items in the registration response, which the SDK logs |
| Workload identity | No per-workload ID. Istio IDs are read in `agent_identity.py` and mapped to names at registration | `WORKLOAD_SPIFFE_ID` per workload, one ServiceAccount per agent ([section 4.4](#44-workload-identities)). The SDK derives a registry name from the card name, lowercased with spaces turned into hyphens (`sdk/prometheus_api/agent/registry.py`), but doesn't check it; it must also be a valid RFC 1123 name, so validate it at registration, and in `setup_agent.py` so that a bad name fails when the agent is scaffolded |
| Agent card | The registry stores `agent_card_params`; the client-agent fetches each agent's well-known card for per-skill metadata (`tool_discovery.py`). No card declares `securitySchemes` | The registry keeps the full card the agent serves, and the client-agent reads only that copy (J-17). The SDK adds [section 5.3](#53-what-the-agent-card-declares)'s `securitySchemes` and `securityRequirements` to every card |
| Task store | `RedisTaskStore` ([`sdk/prometheus_api/agent/task_store.py`](../../../sdk/prometheus_api/agent/task_store.py)) keys tasks as `a2a:task:{task_id}`, records no owner, and ignores `context` in `get` and `list` | Owner-keyed storage and every check of [section 7.1](#71-task-access), taking the owner from the request's verified identity, which a2a-sdk passes to the store as its call context. The cut-over deletes every stored task (`a2a:task:*`), since none has an owner and their histories hold the old `userToken`s |
| Paused tasks | The client-agent resumes by re-sending `taskId` with the same token (`tool_discovery.py`, `agent_loop.py`). It handles only `TASK_STATE_INPUT_REQUIRED`; an `AUTH_REQUIRED` reply is treated as a result, or as malformed if its status part isn't a JSON object | A continue exchange for every resumed message and every `GetTask`, `CancelTask` or `SubscribeToTask` ([section 6](#resuming-a-paused-task)). Handle `TASK_STATE_AUTH_REQUIRED` per [section 6](#refusals-and-a2a-task-states): read `authRequired`, pass it up to the backend's turn, and resume after the approval or grant. The SDK's credential pause on `grant_required` moves from `INPUT_REQUIRED` to `AUTH_REQUIRED` |
| Approvals | No `call` binding; approvals aren't tied to the parameters that run. Whether a skill needs approval comes only from the agent's own card (`requires_approval`, read in `agents/client-agent/capability_cache.py`) | `prometheus_api.canonical_params_hash` ([section 6](#6-the-exchange-route) step 8), used by the client-agent, the approval record and the gateway. A skill needs approval when the grant's `requires_approval` lists it or the card marks it. The gateway records each approval's use by approval ID, so one approval releases one call whatever `call_id` the client-agent sends. `call_id` stays unique within a run, for audit |
| Agent-side credential brokers | `CREDENTIAL_BROKER=vault` logs in to Vault's JWT auth with today's shared-audience token and caches the Vault token per user, not per agent (`sdk/prometheus_api/credentials/vault_broker.py`, `_get_vault_token`). `CREDENTIAL_BROKER=env`, the default, ignores the user and gives every agent the deployment's DeepLynx and SLURM credentials (`env_broker.py`, `get_credential`) | Retire `vault` when the backend broker (`CREDENTIAL_BROKER=platform`, [Credential Plane](../design/credential-plane.md)) lands. With per-agent audiences, `vault` would need a Vault JWT role per agent, or one role that accepts every agent's audience, which would make any agent's token usable at Vault. Keep `env` for development only, and refuse it outside development |
| Configuration | `USER_IDENTITY_TTL=7200`, `USER_IDENTITY_AUD=prometheus-agents`. Nothing says whether a deployment is development | `AGENT_TOKEN_TTL_SECONDS=600` (capped by the code constant `AGENT_TOKEN_MAX_SECONDS=900`), `RUN_MAX_SECONDS=28800`, `MAX_ORCHESTRATION_DEPTH=1`. `PROMETHEUS_DEPLOYMENT` (`development` or `production`, default `production`) decides every "outside development" rule in this ADR; `scripts/init_env.py` writes `development` into a local `.env`, so `make up` and CI keep working. `USER_IDENTITY_AUD`, `USER_IDENTITY_TTL`, `AGENT_SECRET_REQUIRED` and an agent's `LITELLM_MASTER_KEY` are retired, and the backend and the SDK log a startup warning naming each one that is still set, so an existing agent's compose file and `.env` show what to remove |

A possible build order: (0) per-workload keys, the grant file and the workload-token route, since every later step's caller check depends on them; (1) the SDK verifier fixes (`cache_keys`, `lifespan`, `typ`, claim checks) and the header instead of the query parameter, which help whatever else happens; (2) the run record, `typ`/`jti`/`act` and per-agent `aud` in the minted token, with the client-agent asking the backend for each specialist's token, the token moved to headers on both hops, the agent inbound check, the gateway checks, the owner-keyed task store, and the refresh and continue exchanges, which close the exposure above only together and ship in the one coordinated release (without refresh and continue, the gateway's single-use rule and the 10-minute lifetime would break every resumed task and every tool call longer than 10 minutes); (3) the sub-orchestrator exchange and `AUTH_REQUIRED` handling; (4) the `sub` migration; (5) certificate binding with PPLT-356.

The documents that need changes to match this ADR are listed under [Follow-on work](#follow-on-work).

[a2a]: https://a2a-protocol.org/v1.0.1/specification/
[a2a-main]: https://github.com/a2aproject/A2A/blob/bdd9c9edfaeb11c33714fee059bd73c65ddda4d9/docs/specification.md#764-in-task-authorization-scope
[adr-001]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/34866090
[adr-003]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/34866140
[adr-004]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/42041369
[adr-005]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/43319553
[istio-spire]: https://istio.io/v1.28/docs/ops/integrations/spire/
[oas-3.2]: https://spec.openapis.org/oas/v3.2.0.html#security-scheme-object
[oas-3.2-secreq]: https://spec.openapis.org/oas/v3.2.0.html#security-requirement-object
[pplt-34]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/35127425
[spiffe-id]: https://github.com/spiffe/spiffe/blob/14c9d4ff5094a8a6bd1613136bba3d4e46a799f7/standards/SPIFFE-ID.md
