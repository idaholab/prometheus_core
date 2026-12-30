# Agent Registration and On-Demand Instances

| | |
| --- | --- |
| **Status** | Proposed 2026-12-17. Not built. |
| **Approver** | Daniel Schwen |
| **Related** | [Agent Network Isolation](agent-network-isolation.md), [ADR-004 Agent Registry and A2A Gateway][adr-004], [ADR-005 Agent Workload Identity (mTLS)][adr-005] (§2.1 enrollment), [ADR-007 Platform JWT Architecture](../adr/0007-design-platform-jwts.md) (J-14 grants, J-17 cards, §6 exchange), [Credential Plane for Agents](credential-plane.md), [Request-Scoped Agent Objects](request-scoped-agent.md), the Helm chart in PR [#394][pr-394], PPLT-369 (signed images) |

This document says how an agent becomes allowed to run on the platform, how the
platform starts and stops instances of it, and how a call finds the right instance.
It replaces agent self-registration. It covers Kubernetes and a Docker driver for
local work. Identity, mTLS and network policy are in
[Agent Network Isolation](agent-network-isolation.md).

Readers: backend, SDK and chart developers, agent authors, and the owners of ADR-004,
ADR-005 and ADR-007, who need to accept the changes in
[section 12](#12-changes-to-existing-decisions).

## 1. Problem today

- **Agents register themselves.** Each agent posts its card and URL to
  `POST /v1/agents` at startup, and the first workload to claim a name owns it. The
  platform learns what an agent is only after it is already running.
- **Agents are deployed statically.** Compose and the #394 chart start one copy of
  every agent, shared by all users, whether or not anyone uses it.
- **There is no notion of scope.** An agent can't be limited to one user or one
  conversation, which multi-tenancy needs.
- **What may run is not recorded.** ADR-005 §2.1 decided that enrollment is the
  approval of an image digest, stored outside Valkey, but nothing implements it.
- **Grants are a file keyed by workload identity** (ADR-007 J-14). That works for a
  fixed set of workloads. It doesn't work when each instance has its own identity
  ([Agent Network Isolation](agent-network-isolation.md) NI-7).

## 2. Decisions

| # | Decision |
| --- | --- |
| AR-1 | **An agent may run only from an approved image digest.** A platform administrator approves it; the approval is a row in admin-db. |
| AR-2 | **The image carries its own description.** The last layer of an agent image holds the agent card and a manifest at a fixed path. The platform reads that one layer from the registry, without pulling or running the image. |
| AR-3 | **The approval holds the agent's grant.** What ADR-007 J-14 puts in `agent_grants.json` (services, tags, approval-gated skills, orchestrator flag) is stored with the approval, keyed by agent name, along with the scope, the allowed outside hosts and the resource limits. An instance's identity maps to its agent, and so to its grant, through the instance record. |
| AR-4 | **Agents no longer register themselves.** The platform already has the card and assigns each instance its address. `POST /v1/agents` is removed. |
| AR-5 | **A separate service, the registrar, starts and stops instances.** It is the only workload with Kubernetes API rights, and only in the agents namespace. Only the backend may call it. |
| AR-6 | **Three scopes: shared, per user, per conversation.** The image declares which it supports; the administrator picks one at approval. |
| AR-7 | **The backend picks the instance.** A caller names an agent. The backend resolves the instance from the user and conversation in the caller's agent token, and has the registrar start one if none is running. |
| AR-8 | **Instances start on first use and stop when idle.** State that must survive a stop lives behind the backend's agent-state API. |
| AR-9 | **One active digest per agent name.** A new approval replaces it for new instances; running instances finish on the old one. Revoking a digest stops its instances at once. |
| AR-10 | **Every specialist agent goes through the registrar.** The backend, client-agent, frontend, datastores and registrar stay chart-installed. |
| AR-11 | **One spawner interface, two drivers:** Kubernetes, and Docker for local work. |
| AR-12 | **Limits are set by the administrator**: instances per user and in total, and CPU and memory per agent. They never come from the image. |
| AR-13 | **Images come only from registries the administrator allows.** Only the registrar holds pull credentials. |

## 3. Architecture

```mermaid
flowchart TD
  AD[Administrator] -->|approve image| BE
  subgraph P["namespace prometheus"]
    BE["backend<br/>approvals, instance table, gateway, exchange"]
    PG[(admin-db)]
    REG[registrar]
    CA[client-agent]
  end
  RG[(Image registry)]
  subgraph A["namespace prometheus-agents"]
    I1["instance<br/>ServiceAccount, Deployment, Service"]
  end
  BE -->|read card layer by digest| RG
  BE --> PG
  REG -->|read approvals| PG
  CA -->|exchange, then /a2a/agent| BE
  BE -->|get or create instance| REG
  REG -->|create, delete| I1
  BE -->|forward| I1
```

## 4. What an agent image contains

The image's last layer holds one directory, `/prometheus/agent/` (the path is fixed
by the SDK), with two files:

- **`card.json`**: the A2A agent card, as the agent serves it today, without a `url`.
  The platform assigns the address.
- **`manifest.json`**: what the agent asks of the platform.

```json
{
  "manifest_version": 1,
  "agent_name": "corrosion-agent",
  "scopes": ["shared", "user", "conversation"],
  "services": [{"service_type": "deeplynx", "actions": ["read_artifact"]}],
  "accepts_tags": ["sensitive"],
  "egress": ["api.anthropic.com:443"],
  "cache": {"size": "10Gi"},
  "resources": {"requests": {"cpu": "250m", "memory": "512Mi"}}
}
```

Everything in the manifest is a **request**. The administrator's approval decides
([section 6](#6-approval)), and the card and manifest can narrow the approval but
never widen it, which is ADR-007 J-14's rule. `resources` is a hint shown to the
administrator.

The manifest names no port. The platform chooses the port an instance listens on and
sets `AGENT_PORT` when it starts it, which the SDK's `run()` reads. An image whose
agent passes `run()` any other port fails its build.

**How the files get there.** The agent's Dockerfile ends with one step that writes
them from the agent's own code, so they can't drift from it:

```dockerfile
# Last instruction: nothing may follow it
RUN python -m prometheus_api.agent.describe --out /prometheus/agent
```

The module name is a proposal; the SDK provides it. `agent-template` ships the line.

**How the platform reads them.** With the registry's HTTP API and nothing else:

1. Resolve the reference to a digest. For a multi-platform image, the approved digest
   is the index, and the platform reads the manifest for the architecture the cluster
   runs.
2. Fetch the image manifest and take its last layer.
3. Fetch that layer, check it against its digest, and read the two files from it. The
   layer is small, because it holds only these files.
4. Refuse the image if the files aren't in the last layer, are malformed, or exceed a
   size cap.

Reading only the last layer is deliberate: the last layer wins in the running
container, so what the platform reads is what the agent will serve. The approved
digest covers the layer, so the description can't be changed without a new approval.

## 5. Records

All in admin-db, owned by the backend.

**`agent_images`**: one row per approved digest.

| Field | Meaning |
| --- | --- |
| `agent_name` | From the manifest. RFC 1123 name (ADR-007 §4.4). |
| `image`, `digest` | The repository and the approved `sha256:` digest. The registrar starts `image@digest`, never a tag. |
| `status` | `active`, `superseded` or `revoked`. One `active` row per `agent_name` (AR-9). |
| `card`, `manifest` | As read from the image. The registry's copy of the card (ADR-007 J-17). |
| `scope` | `shared`, `user` or `conversation`: the administrator's choice among the manifest's `scopes`. |
| `grant` | Services and actions, `accepts_tags`, `requires_approval`, `orchestrator`: the contents of ADR-007's agent grant. |
| `egress` | The approved outside hosts ([Agent Network Isolation](agent-network-isolation.md) §6). |
| `resources`, `replicas`, `idle_timeout_seconds` | Set by the administrator. `replicas` applies to shared agents only. |
| `approved_by`, `approved_at` | Audit. |

**`agent_instances`**: one row per instance that is starting, running or stopping.

| Field | Meaning |
| --- | --- |
| `instance_id` | Generated. |
| `agent_name`, `digest` | The approval it was started from. |
| `scope_key` | Empty for shared, the user ID for per user, the conversation ID for per conversation. `(agent_name, scope_key)` is unique among live instances. |
| `owner_user_id` | The user it serves; empty for shared. |
| `workload_identity` | The instance's SPIFFE ID. Unique. This is how the backend maps a caller to an agent and its grant. |
| `url` | The address the gateway forwards to, assigned by the registrar. |
| `status` | `starting`, `ready`, `stopping`, `failed`. |
| `last_used_at` | Updated by the gateway; drives the idle timeout. |

**`allowed_registries`**: the registries images may come from (AR-13).

Chart-installed workloads (the client-agent, viewer-only services) are not in these
tables. Their grants stay in the file ADR-007 describes, installed by the chart.

## 6. Approval

```mermaid
sequenceDiagram
  participant AD as Administrator
  participant BE as Backend
  participant RG as Image registry
  AD->>BE: submit image reference
  Note over BE: registry allowed?
  BE->>RG: resolve to digest, fetch last layer
  BE-->>AD: card, manifest, digest, and what differs from the active approval
  AD->>BE: approve: scope, grant, egress, resources, limits
  Note over BE: write agent_images row (active)<br/>previous row becomes superseded<br/>audit agent_image_approved
```

- **Who.** A platform administrator, through the backend's admin API and UI
  (permissions per [ADR-008](../adr/0008-enforce-route-permissions.md)).
- **What they decide.** The scope, the grant, the outside hosts, the resources and
  the limits. The defaults shown are the image's requests. Nothing is granted by
  default.
- **A new version** is a new submission. The administrator sees what changed in the
  card and manifest since the active approval.
- **Revocation** sets `revoked`, and the backend tells the registrar to stop every
  instance of that digest. If no other digest is active, the agent disappears from
  discovery.
- **Signed images.** If cosign is adopted (PPLT-369), a valid signature from a
  trusted key could pre-fill or skip the manual step. Not part of this design.

## 7. The registrar

A small service in `prometheus`, with one job: make the agents namespace match the
instance table.

**API** (called only by the backend, over mTLS):

| Call | Effect |
| --- | --- |
| Get or create an instance for `(agent_name, scope_key)` | Idempotent. Returns the instance once it is `ready`, or its failure. |
| Stop an instance, or every instance of a digest | Deletes its objects. |
| Apply an agent's approval | Writes the per-agent egress objects ([Agent Network Isolation](agent-network-isolation.md) §6). |

**What it creates per instance**, in `prometheus-agents`, all labelled with the
agent name and instance ID:

- A ServiceAccount, which gives the instance its identity.
- A Deployment with one replica (or `replicas`, for a shared agent), running
  `image@digest`, with the administrator's resource limits, the agent's read-only
  cache volume if it has one, and no service account token mounted.
- A Service, whose name becomes the instance's `url`.

**What it puts in the instance's environment:** the backend's address, the JWKS URL,
the instance's own workload identity (ADR-007's `WORKLOAD_SPIFFE_ID`), its agent
name and its instance ID. No secret, apart from the interim LLM key
([Agent Network Isolation](agent-network-isolation.md) §10).

**What it checks itself.** The registrar reads `agent_images` and
`allowed_registries` from admin-db with a read-only role, and refuses to start
anything whose digest isn't `active` or whose registry isn't allowed. The backend's
request names an agent and a scope key, never an image, so a faulty or compromised
backend can't make the registrar run an arbitrary image. Whether the registrar reads
the database or is handed the approval by the backend is
[open question](#13-open-questions) Q-2.

**Its rights.** A Role in `prometheus-agents` only: ServiceAccounts, Deployments,
Services, and the Istio objects for egress. It has no rights in `prometheus`, so it
cannot start a pod under the backend's ServiceAccount. Pull credentials for private
registries are a Secret only the registrar's Role can attach to instances.

**Cache volumes.** One volume per agent, shared read-only by its instances, filled
by a one-off job when the agent is approved. The manifest asks only for a size: the
platform chooses where the volume is mounted and gives the agent that path in
`PROMETHEUS_CACHE_DIR`. An instance has no persistent volume of its own.

**Ready.** An instance is `ready` when its pod passes its readiness probe
(`/healthz`). The registrar writes the instance row, including `workload_identity`
and `url`, before the pod starts, so the backend knows the identity before the
instance makes its first call.

## 8. How a call finds its instance

A caller only ever names an agent. In ADR-007's flow, the client-agent first asks the
exchange route for a token for the target, then sends the call through the gateway.
The instance is chosen at the exchange:

1. The backend takes the caller's identity from mTLS, and the user and conversation
   from the caller's own agent token. Nothing comes from the request body.
2. It reads the target agent's `active` approval and its scope.
3. It builds the scope key: empty, the token's `sub`, or the token's
   `conversation_id`.
4. It looks up a live instance for `(agent_name, scope_key)`. If there is none, it
   asks the registrar for one and waits until it is `ready`. Two racing exchanges get
   the same instance, because the pair is unique.
5. It mints the target's agent token with `aud` and `act.sub` set to **that
   instance's** identity, and computes scope from the approval's grant.
6. The gateway forwards the call to the instance's `url` and updates
   `last_used_at`.

The instance verifies the token as ADR-007 §7 says. Because the audience is its own
identity, a per-user instance refuses a call minted for any other instance, even if
routing went wrong.

**While an instance starts**, the exchange takes longer. The backend emits a status
event ("Starting corrosion-agent…") on the turn's stream, and gives up after a
timeout with a failed tool call the orchestrator can report.

**Discovery.** `GET /v1/agents` lists agents with an `active` approval, from the
cards in admin-db, whether or not an instance is running. The client-agent reads
skill metadata from there and no longer fetches any agent's well-known card
(ADR-007 J-17).

**`GET /api/agents`.** `reachable` only makes sense for a running instance. An agent
with none is reported as available and not running.

## 9. Scopes and lifecycle

| | Shared | Per user | Per conversation |
| --- | --- | --- | --- |
| Serves | Everyone | One user, all their conversations | One conversation |
| Scope key | — | User ID | Conversation ID |
| Started | When approved, and kept running | On the user's first call to the agent | On the conversation's first call to the agent |
| Stopped | When superseded or revoked | Idle timeout; user offboarded | Idle timeout; conversation deleted |
| Isolation between users | Inside the agent, per request (ADR-007 J-16) | By instance | By instance |

- **Idle** means no forwarded call and no open stream for the approval's
  `idle_timeout_seconds`.
- **Paused tasks keep an instance alive.** A2A task records live inside the agent
  process (ADR-004 §7.2). An instance with a task the gateway holds a binding for, in
  a run that is still active (ADR-007 §6), is not stopped for idleness, or a resume
  would find nothing. The run's own lifetime bounds this.
- **State across a stop.** Anything else an agent needs later goes through the
  agent-state API ([Request-Scoped Agent Objects](request-scoped-agent.md)).
- **Upgrades.** New instances use the new active digest. Running ones are not
  restarted; they idle out. Shared agents are rolled by the registrar.
- **Limits.** The backend refuses to start an instance past the per-user or total
  cap, with a message that says which limit was hit. Nothing is queued.

| Failure | Result |
| --- | --- |
| Image can't be pulled, or the pod never becomes ready | The instance is `failed` and removed; the call fails with the reason; the next call tries again. |
| An instance crashes mid-call | The stream drops; the gateway cancels pending approvals as today ([user-approval §7](user-approval.md#7-restart-behaviour)); Kubernetes restarts the pod. |
| The registrar is down | Running instances keep serving; calls that need a new instance fail. |
| The backend restarts | The instance table is in admin-db, so nothing is lost. |

## 10. Docker driver

For local development and CI. The same backend code, the same tables and the same
routing; only the registrar's driver differs.

| | Kubernetes | Docker |
| --- | --- | --- |
| How it starts an instance | ServiceAccount, Deployment, Service | A container on the Compose network, through the Docker socket |
| Identity | Certificate from the mesh | ADR-007 §6.1's interim scheme: the registrar makes a keypair per instance, stores the public key with the instance row, and mounts the private key into the container |
| Network isolation | Mesh policy and NetworkPolicy | None. As today in Compose |
| Image source | Allowed registries, by digest | Also a local image, or a Dockerfile path |

- **The Docker socket** is mounted into the registrar container only. It gives full
  control of the host's Docker, so this driver is refused unless
  `PROMETHEUS_DEPLOYMENT=development` (ADR-007's setting).
- **Local images.** A locally built image has no registry digest. The driver
  identifies it by its image ID and reads `/prometheus/agent/` from it by creating a
  container without starting it and copying the files out.
- **A Dockerfile path.** The driver builds it, then treats the result as a local
  image.
- **Approval in development.** A development-only setting approves local images
  automatically, with the manifest's requests as the grant. On a developer's own
  stack the developer is the administrator.
- **The agents in this repository.** `make generate` stops writing a Compose service
  per agent and writes the list of agent directories for the registrar to build and
  start. `make check` waits for approvals, not registrations.
- **k3d.** Uses the Kubernetes driver. A developer builds and pushes to the local
  registry the #394 scripts already create, and approves the image like any other.

## 11. Threats

| Threat | What stops it |
| --- | --- |
| An unapproved image runs as an agent | The registrar starts only `active` digests from allowed registries, and nothing else can create pods in the agents namespace. |
| An image changes after approval | It is started by digest; a changed image is a different digest. |
| An agent takes over another's name or traffic | There is no registration to take over. Names and addresses come from the approval and the registrar. |
| An agent's card claims more than it should have | The card and manifest only narrow the administrator's grant (ADR-007 J-14). |
| The backend asks the registrar for something it shouldn't | The request names an agent and scope key only; the registrar checks the approval itself. |
| The registrar is compromised | It can start approved images and stop instances in the agents namespace. It has no rights in `prometheus`, no write access to admin-db, and can't mint tokens. |
| A user exhausts the cluster by starting instances | Per-user and total caps; administrator-set resource limits. |
| The Docker socket is reachable in production | The Docker driver refuses to start outside development. |

## 12. Changes to existing decisions

Each needs the approver's sign-off.

| # | Document | Today | Proposed |
| --- | --- | --- | --- |
| C-7 | ADR-004 §2, ADR-007 §6.1 | Agents register with `POST /v1/agents`; registration checks the name and URL against the grant | No self-registration. The card comes from the approved image and the URL from the registrar (AR-4) |
| C-8 | ADR-005 §2.1 | A workload gets a certificate only if its digest is approved, enforced by SPIRE attestation or an admission rule | Approval is enforced by the registrar, the only thing that can start an agent pod (AR-1, AR-5). An admission rule can be added as a second layer ([open question](#13-open-questions) Q-3) |
| C-9 | ADR-007 J-14, §3 | Grants are a file mounted into the backend, keyed by workload identity | For spawned agents, the grant is part of the approval in admin-db, keyed by agent name; the instance row maps identity to agent (AR-3). The file stays for chart-installed workloads |
| C-10 | ADR-007 §6 | The exchange request's `audience` is the target's workload identity | The request names the target agent; the backend resolves the instance and sets the audience (section 8) |
| C-11 | ADR-004 §2 | Registrations live in the Valkey hash `prometheus:agent-registry` | Approvals and instances live in admin-db, which is where ADR-004 §3 expected the governed registry to go |

C-1 to C-6 are in [Agent Network Isolation](agent-network-isolation.md) §12.

## 13. Open questions

| # | Question | Who decides |
| --- | --- | --- |
| Q-1 | Is the client-agent ever started per user? It is chart-installed and shared here, and it holds Valkey access for every user's conversations. | Approver |
| Q-2 | Does the registrar read approvals from admin-db itself (proposed), or trust what the backend sends? | Approver |
| Q-3 | Add an admission rule (ValidatingAdmissionPolicy or Kyverno) that rejects any pod in the agents namespace not pinned to an approved digest? It guards against mistakes by cluster administrators, the one party RBAC doesn't restrict. | Chart and EKS owners |
| Q-4 | Default idle timeouts per scope, and the start timeout. | After measuring start times on k3d |
| Q-5 | Should per-user LLM keys come from the broker before this ships, so that no instance holds the platform LLM key? | Credential Plane owner |
| Q-6 | How viewer-only services ([Viewer Registry](viewer-registry.md)) are approved: through the same image approval, or left chart-installed. | Viewer Registry owner |

## 14. Rollout

Steps 1 to 3 change nothing for running agents.

| Step | Work |
| --- | --- |
| 1 | SDK: `describe` writes the card and manifest; `agent-template` and every agent's Dockerfile add the last layer. |
| 2 | Backend: read the card layer from a registry; `agent_images` and `allowed_registries`; admin API and UI for approval. Self-registration still works. |
| 3 | Registrar with the Docker driver; `agent_instances`; the backend routes shared agents through it in Compose. |
| 4 | Exchange and gateway resolve instances (section 8); discovery reads approvals; `POST /v1/agents` removed. Depends on ADR-007's exchange route (PPLT-31). |
| 5 | Kubernetes driver; the chart installs the registrar and drops `templates/agents.yaml`. Depends on [Agent Network Isolation](agent-network-isolation.md) steps 2 to 4. |
| 6 | Per-user and per-conversation scopes: idle timeouts, limits, the "starting" status event. |
| 7 | Revocation, upgrades, cache volumes. |

[adr-004]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/42041369
[adr-005]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/43319553
[pr-394]: https://github.com/idaholab/prometheus_core/pull/394
