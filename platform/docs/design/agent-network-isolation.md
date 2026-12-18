# Agent Network Isolation: Istio mTLS, Per-Instance Identity and Static Policies

| | |
| --- | --- |
| **Status** | Proposed 2026-12-17. Not built. |
| **Approver** | Daniel Schwen |
| **Related** | [ADR-004 Agent Registry and A2A Gateway][adr-004], [ADR-005 Agent Workload Identity (mTLS)][adr-005] (resolves D-1 and D-2), [ADR-007 Platform JWT Architecture](../adr/0007-design-platform-jwts.md), [Agent Registration and On-Demand Instances](agent-registration.md), [Credential Plane for Agents](credential-plane.md), the Helm chart in PR [#394][pr-394], Jira epic PPLT-347 (PPLT-348, 352, 353, 354) |

This document says how workloads in the Kubernetes deployment prove who they are to
each other, which of them may talk, and what record of a call the platform keeps. It
covers Kubernetes only. How agent instances are approved and started is in
[Agent Registration and On-Demand Instances](agent-registration.md); the two documents
are meant to be read together.

Readers: whoever builds PPLT-348 to PPLT-354, the chart's maintainers, and the owners
of ADR-005 and ADR-007, who need to accept the changes in [section 12](#12-changes-to-existing-decisions).

## 1. Problem today

- **Nothing limits who can reach what.** The chart in PR #394 has no NetworkPolicy and
  no mesh. Every pod can open a connection to every other pod, to Valkey and to
  Postgres.
- **Every hop is plain HTTP.** `REGISTRY_URL`, `JWKS_URL` and each agent's
  `EXTERNAL_AGENT_URL` are `http://`.
- **Every agent holds the same secrets.** The chart's shared Secret gives each agent
  `AGENT_SECRET`, `REDIS_PASSWORD`, the LLM key and the DeepLynx keys. ADR-005 §1
  lists what any holder of `AGENT_SECRET` can do.
- **The platform will be multi-tenant.** Tenants are users inside one installation.
  Agents will run shared, per user or per conversation
  ([Agent Registration](agent-registration.md) §9), and one user's agent instance must
  not receive another user's traffic.
- **ADR-005 left two choices open:** the CA (D-1) and where TLS ends (D-2). The
  backend already has an `istio` mode that reads the caller's SPIFFE ID from the
  sidecar ([`agent_identity.py`](../../backend/app/agent_identity.py)), and ADR-007
  §4.4 already uses Istio's identity format, but nothing installs or configures a mesh.

## 2. Decisions

| # | Decision |
| --- | --- |
| NI-1 | **Istio provides mTLS and workload identity**, with its built-in CA. This resolves ADR-005 D-1 and D-2. SPIRE is not needed at first; it can become Istio's CA later without changing any identity ([ADR-007 §4.4](../adr/0007-design-platform-jwts.md#44-workload-identities)). |
| NI-2 | **Sidecar mode first**, with native sidecars. Ambient mode is revisited if the number of per-conversation pods makes sidecar memory a problem ([section 9](#9-sidecar-or-ambient)). |
| NI-3 | **Every workload is in the mesh, in strict mode**: backend, client-agent, frontend, Valkey, Postgres, the registrar and every agent instance. Traffic enters through Istio's ingress gateway. |
| NI-4 | **Two namespaces.** `prometheus` holds the platform (backend, client-agent, frontend, datastores, registrar). `prometheus-agents` holds only agent instances. Tenants are still users, not namespaces; the split exists so the registrar's Kubernetes rights stop at the agents namespace ([Agent Registration](agent-registration.md) §7). |
| NI-5 | **The A2A gateway stays.** An agent instance accepts requests only from the backend, and can open connections only to the backend and to the outside hosts its approval lists. Agents never connect to each other. This is ADR-005 §2.3. |
| NI-6 | **Policies are static.** One set of label-based policies covers every agent instance. Nothing is written to Kubernetes when a conversation starts or ends. Which agent may call which, for which user and conversation, is decided per call by the backend ([section 7](#7-what-makes-a-call-verifiable)). |
| NI-7 | **One ServiceAccount per agent instance**, so the certificate names the instance. The identity is opaque (ADR-007 J-2): the backend maps it to an agent, user and conversation through the instance record. |
| NI-8 | **NetworkPolicy sits under the mesh policy** as a second layer, so a pod whose proxy is bypassed or misconfigured is still confined. |
| NI-9 | **Outside access is an allow-list per agent**, taken from the agent's approval and applied to every instance of it ([section 6](#6-traffic-leaving-the-cluster)). |
| NI-10 | **Agents sign nothing.** A call is verifiable through mTLS on both hops, the backend-signed agent token of ADR-007, and the backend's audit row ([section 7](#7-what-makes-a-call-verifiable)). |
| NI-11 | **Agent instances receive no shared Secret.** User credentials come only from the credential broker, per operation. The platform LLM key is the one interim exception ([section 10](#10-what-changes-in-the-chart)). |

## 3. Architecture

```mermaid
flowchart TD
  U[Browser] -->|HTTPS| IGW[Istio ingress gateway]
  subgraph P["namespace prometheus (strict mTLS)"]
    FE[frontend]
    BE["backend<br/>registry, A2A gateway, token exchange, broker"]
    CA[client-agent]
    REG["registrar<br/>the only workload with Kubernetes rights"]
    VK[(Valkey)]
    PG[(Postgres)]
  end
  subgraph A["namespace prometheus-agents (strict mTLS)"]
    I1["instance: corrosion-agent<br/>shared"]
    I2["instance: thermal-agent<br/>user A"]
    I3["instance: thermal-agent<br/>user B"]
  end
  EGW[Istio egress gateway]
  IGW --> FE
  IGW --> BE
  BE <-->|mTLS| CA
  BE --> VK
  CA --> VK
  BE --> PG
  BE -->|start, stop| REG
  REG -.->|creates| A
  BE <-->|mTLS| I1
  BE <-->|mTLS| I2
  BE <-->|mTLS| I3
  I1 --> EGW
  I2 --> EGW
  EGW -->|allow-listed hosts| X[LLM provider, DeepLynx]
```

Every arrow between two pods is mTLS. There is no arrow between two agent instances,
and none from an agent instance to Valkey, Postgres, the frontend or the registrar.

## 4. Identity

- **Form.** A workload identity is the SPIFFE ID Istio issues,
  `spiffe://<trust-domain>/ns/<namespace>/sa/<service-account>`, as in
  [ADR-007 §4.4](../adr/0007-design-platform-jwts.md#44-workload-identities). The trust
  domain is ADR-007's open question Q-6.
- **Platform workloads** each have their own ServiceAccount in `prometheus`, created
  by the chart: `backend`, `client-agent`, `frontend`, `registrar`, `redis`,
  `admin-db`.
- **Agent instances** each get a new ServiceAccount in `prometheus-agents`, created by
  the registrar when it starts the instance and deleted with it. The name is derived
  from the instance ID, not from the agent name, and nothing reads meaning from it.
- **The certificate.** Istio issues it to the pod's proxy, keeps it short-lived and
  rotates it. No key is in an image, and the SDK holds no TLS code (ADR-005 D-2).
- **How the backend learns the caller.** As today in `istio` mode: its sidecar
  forwards the verified peer identity in `x-forwarded-client-cert`. The lookup changes
  from "SPIFFE ID → registered name" to "SPIFFE ID → instance record"
  ([Agent Registration](agent-registration.md) §5), which gives the agent, the scope,
  and the user or conversation the instance belongs to.
- **How an agent knows the caller is the backend.** Its sidecar refuses every other
  identity ([section 5](#5-who-may-talk-to-whom)), so a request that reaches the
  agent's port came from the backend. The agent still verifies the agent token on
  every request (ADR-007 §7).
- **Root of trust.** Whoever can create a ServiceAccount or a pod in a namespace can
  obtain an identity there. In `prometheus-agents` that is the registrar only; in
  `prometheus` it is the chart install only. Cluster administrators can do both, as
  they can do anything else.

## 5. Who may talk to whom

| From | To | Allowed |
| --- | --- | --- |
| Ingress gateway | frontend; backend `/api/*` and its browser-facing routes | Yes |
| backend | client-agent, every agent instance (A2A and `/healthz`), Valkey, Postgres, registrar | Yes |
| client-agent | backend's agent-facing routes; Valkey (its ACL user, ADR-004 §7.3) | Yes |
| agent instance | backend's agent-facing routes (`/a2a`, `/v1`, `/internal`, the JWKS) | Yes |
| agent instance | the egress gateway, for its allow-listed hosts | Yes |
| registrar | the Kubernetes API; Postgres (read-only, [Agent Registration](agent-registration.md) §7) | Yes |
| agent instance | another agent instance, client-agent, Valkey, Postgres, registrar, frontend, backend `/api/*` | No |
| anything else | anything | No |

Three kinds of object enforce this. All are created by the chart, selected by labels,
and unchanged while the platform runs.

**Strict mTLS in both namespaces.** A proxy refuses plaintext.

```yaml
apiVersion: security.istio.io/v1
kind: PeerAuthentication
metadata: {name: default, namespace: prometheus-agents}
spec:
  mtls: {mode: STRICT}
```

**Authorization policies.** Each namespace gets an allow-nothing policy, then one
allow rule per row of the table. For agent instances, one rule covers them all:

```yaml
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata: {name: agents-accept-backend-only, namespace: prometheus-agents}
spec:
  action: ALLOW
  rules:
    - from:
        - source:
            principals: ["<trust-domain>/ns/prometheus/sa/backend"]
```

The backend's own policy allows the ingress gateway on browser routes, and
identities from `prometheus-agents` plus the client-agent on agent-facing routes
only. Valkey allows the backend and the client-agent; Postgres allows the backend and
the registrar.

**NetworkPolicy.** Both namespaces deny all ingress and egress by default, then allow
the same pairs by pod label and namespace, plus DNS and the Istio control plane. The
agents namespace allows egress only to the backend and to the egress gateway. This
layer cannot tell one agent instance from another, and doesn't need to: no rule lets
one reach another.

NetworkPolicy needs a CNI that enforces it. k3s, which k3d runs, includes an
enforcer. On EKS it has to be turned on (the VPC CNI's network policy support, or
Calico or Cilium). Which one is used on EKS is [open question](#13-open-questions) Q-3.

**Health probes.** The kubelet's probes are rewritten by the sidecar injector, so
they keep working under strict mTLS. The backend's reachability check
(`GET /healthz`, behind `GET /api/agents`) arrives with the backend's identity and is
covered by the rule above.

## 6. Traffic leaving the cluster

Agents stay inside the cluster. An agent that needs an outside service lists the
hosts in its image; the admin approves the list
([Agent Registration](agent-registration.md) §4, §6). Every agent needs its LLM
provider's host until the platform has an LLM gateway, at which point that host moves
from each agent's list to the gateway's.

The list is applied in layers. The first two need no per-instance objects.

| Layer | Object | What it does | Written |
| --- | --- | --- | --- |
| 1 | Mesh-wide `outboundTrafficPolicy: REGISTRY_ONLY`, a `ServiceEntry` per approved host, and one Istio `Sidecar` resource per agent, selected by the agent's label | An instance's proxy only knows routes to the backend and its agent's approved hosts | By the registrar, when an agent is approved or its approval changes |
| 2 | NetworkPolicy on `prometheus-agents` | No pod can leave the cluster except through the egress gateway | By the chart |
| 3 | `AuthorizationPolicy` on the egress gateway, per agent, listing the identities of that agent's running instances | The gateway itself refuses a host the calling instance's agent wasn't approved for | By the registrar, when an instance starts or stops |

Layer 1 alone is not a security boundary, because a compromised container could try
to avoid its own proxy. Layers 2 and 3 are what hold in that case. Layer 3 is the only
place in this design where an object changes per instance. If it is late, the effect
is that an instance's first outside call is refused for a moment, never that a call is
wrongly allowed. Whether layer 3 ships in the first version is
[open question](#13-open-questions) Q-4.

Managed datastores (RDS, ElastiCache) are outside the mesh. The backend reaches them
with their own TLS, through the same egress path, and no agent may.

## 7. What makes a call verifiable

"Signed traffic" here means three things, none of which is a signature made by an
agent.

| Hop | Who is on the other end (transport) | On whose behalf (token) | Record |
| --- | --- | --- | --- |
| backend → client-agent | mTLS: the backend's identity | The client-agent's agent token, `Authorization: Bearer` (ADR-007 J-15) | Run record, audit `wst_issued` |
| client-agent → backend (exchange, gateway) | mTLS: the client-agent's identity | Its own agent token; the target's in `X-Agent-Token` | Audit `token_exchanged` |
| backend → agent instance | mTLS: the backend's identity | The instance's agent token, `Authorization: Bearer` | Gateway forward record (`jti`), plus the audit row below |
| agent instance → backend (broker, state, interactions) | mTLS: the instance's identity | Its own agent token, `X-Agent-Token` | The route's own audit row |

- **mTLS replaces the interim workload token.** ADR-007 §6.1 has each agent prove its
  identity with a private key and a workload token until mTLS is enforced. With this
  design the certificate is that proof, and `/internal/workload-token` and the key
  file are not used in Kubernetes. The checks "caller identity = `act.sub`" and "caller
  identity = `client_id`" stay as ADR-007 wrote them.
- **The agent token names one instance.** Its `aud` and `act.sub` are the instance's
  identity, so a token minted for user A's instance of an agent is refused by user B's
  instance of the same agent, and by the backend when anyone else presents it.
- **The gateway writes one audit row per forwarded call**: both verified identities,
  the token's `jti`, `sub`, `workflow_id` and `conversation_id`, the instance ID, the
  agent's image digest, and the outcome. This is new; ADR-007 audits the exchange but
  not the forward.
- **No body hash or message signature is added.** The backend is one end of every
  connection, so nothing sits between the signer and the verifier that could change a
  message. ADR-007 already binds an approved call's parameters to its token
  (`call.params_hash`), which is the one case where the content must match what a
  user saw.

**Who signs: the two options compared.**

| | Backend only (chosen) | Backend and agents |
| --- | --- | --- |
| What it proves | The backend authorized this call, for this user, to this instance; and which identity sent each request | Also that a named agent produced a given result, to someone who wasn't part of the connection |
| Keys | The platform's existing signing key and JWKS | One more key per agent or instance, with enrollment and rotation |
| Fit with existing decisions | ADR-005 §2.1 ("no custom signing") and ADR-007 | Reopens ADR-005 §4, which rejected it |
| Streams | Nothing to add | SSE streams need a signing scheme of their own |

Agent signatures would matter if results were handed to a party that doesn't trust
the backend's record. Nothing in the platform does that, so they are not adopted.

## 8. Option not chosen: agents call each other directly

Per-instance identities and deny-by-default policies would stop an agent calling
another without permission, which is the concern behind ADR-005 §2.3. Direct calls
were still rejected, because the gateway does more than block:

- **Per-conversation checks for shared agents.** A mesh policy says "identity A may
  call identity B". For a shared agent that serves many users it cannot say "only
  inside conversation X".
- **The backend reads the stream.** The approval flow cancels pending approvals when
  a relayed stream ends ([user-approval §7](user-approval.md#7-restart-behaviour)),
  and ADR-007's gateway records task bindings from relayed responses.
- **Tokens.** ADR-007's single-forward rule, approval matching and audience checks
  all happen at the gateway.
- **Timing.** Policies written at conversation start take time to reach every proxy,
  so first calls could fail.

The cost of keeping the gateway is that the backend is on every call, including
streams that last up to 900 s, so its availability and capacity matter more.

## 9. Sidecar or ambient

| | Sidecars (chosen first) | Ambient |
| --- | --- | --- |
| Caller identity to the backend | `x-forwarded-client-cert`, which the backend already reads | Needs a waypoint proxy in front of the backend, or another identity source |
| Policy by path and method | In every proxy | Only at waypoints |
| Egress by hostname | `Sidecar` and `ServiceEntry`, as in [section 6](#6-traffic-leaving-the-cluster) | Through a waypoint or the egress gateway |
| Cost per pod | One proxy container: extra memory and a little start time | None per pod |
| Init containers | Run before the proxy unless native sidecars are used | Not affected |
| FIPS builds | More widely available | To be confirmed ([open question](#13-open-questions) Q-1) |

An on-demand instance's start time is mostly image pull and Python start-up, not the
proxy. Sidecars are chosen because the backend's identity path and both policy kinds
work with them as they are. The choice is revisited if per-conversation instances
make proxy memory significant.

## 10. What changes in the chart

These apply to the chart in PR #394.

- **Namespaces.** Add `prometheus-agents`. Agent instances call the backend by its
  full service name, which the registrar sets in their environment.
- **Agents leave the chart.** `templates/agents.yaml` and the per-agent
  `helm-values.yaml` files are replaced by the registrar
  ([Agent Registration](agent-registration.md)). The chart installs the backend,
  client-agent, frontend, datastores and registrar.
- **A ServiceAccount per platform workload.** Pods keep
  `automountServiceAccountToken: false`, except the registrar. That the injected
  proxy still gets its own token with this setting is to be confirmed in the spike
  ([section 14](#14-rollout), step 1).
- **Init containers.** `waitForBackend` makes a network call before the proxy starts.
  Use native sidecars, or drop the init container and let the SDK's registration
  retry handle ordering.
- **Ingress.** Traefik is replaced by Istio's ingress gateway, or joins the mesh.
- **Policies.** The objects of [section 5](#5-who-may-talk-to-whom) and
  [section 6](#6-traffic-leaving-the-cluster), behind a values switch so a cluster
  without Istio can still install the chart for development.
- **Secrets.** Agent instances get nothing from the shared Secret. `AGENT_SECRET` and
  `REDIS_PASSWORD` stop at the backend and client-agent (ADR-004 §7, ADR-005 §2.5).
  The DeepLynx keys go away with
  [DeepLynx User Credentials](deeplynx-user-auth.md). The platform LLM key is copied
  to a Secret in `prometheus-agents` that instances read, until user LLM keys come
  from the broker or an LLM gateway exists.
- **Backend settings.** `AGENT_IDENTITY_SOURCE=istio` and the trust domain.
- **`http://` URLs.** In a sidecar mesh the application still uses `http://` and the
  proxy encrypts. ADR-007 §5.4 has the backend and SDK refuse `http://` outside
  development, so that rule needs a setting that says the transport is secured by the
  mesh ([section 12](#12-changes-to-existing-decisions), C-5).

## 11. Threats

| Threat | What stops it |
| --- | --- |
| A pod calls an agent instance directly | The instance's proxy accepts only the backend's identity; NetworkPolicy allows only the backend's pods. |
| An agent instance calls another agent, Valkey or Postgres | No policy allows it, at either layer. |
| A workload claims to be another agent or instance | Its certificate names its own ServiceAccount; the backend ignores any name in the request. |
| One user's instance receives another user's call | The gateway routes by the user and conversation in the token it minted; the token's audience is one instance; the instance checks it. |
| A token is copied and replayed | It is refused by every other instance (`aud`), by the backend from any other caller (`act.sub`), and by the gateway a second time (`jti`). It expires in at most 15 minutes. |
| An agent sends data to an outside host | Only allow-listed hosts are routable, and only through the egress gateway. |
| A compromised container bypasses its proxy | NetworkPolicy still confines it to the backend and the egress gateway, and both require mTLS, which it can't complete without the proxy's certificate. |
| Something other than the registrar starts a pod in the agents namespace | Kubernetes RBAC: only the registrar has those rights ([Agent Registration](agent-registration.md) §7). |
| The backend is compromised | Not addressed here. The backend is trusted by every agent, as in ADR-005 and ADR-007. |

## 12. Changes to existing decisions

Each needs the approver's sign-off.

| # | Document | Today | Proposed |
| --- | --- | --- | --- |
| C-1 | ADR-005 D-1, D-2 | Open: SPIRE or mesh identity; Linkerd or Istio | Istio, built-in CA, sidecar mode (NI-1, NI-2) |
| C-2 | ADR-007 §4.4 | One ServiceAccount per workload, named after its registry name, in `prometheus` | One per agent instance, with a generated name, in `prometheus-agents` (NI-4, NI-7) |
| C-3 | ADR-005 §2.3 | "On the network, agents can reach only the backend" | The backend, plus the outside hosts in the agent's approval, through the egress gateway (NI-9) |
| C-4 | ADR-005 §2.6, ADR-007's reserved `cnf` claim, PPLT-356 | Bind agent tokens to the certificate thumbprint (`cnf.x5t#S256`) | Don't. Istio rotates certificates, and the application never sees its own. The binding that matters, "the presenter's verified identity equals `act.sub`", is already ADR-007 J-12 once mTLS supplies the identity. Close PPLT-356 or restate it as that check. |
| C-5 | ADR-007 §5.4, §16 | The backend and SDK refuse `http://` URLs outside development | Allow `http://` when a setting declares that the mesh secures the transport |
| C-6 | ADR-007 §6.1 | Workload token from a per-agent private key, until mTLS | Not used in Kubernetes; kept for Docker ([Agent Registration](agent-registration.md) §10) |

ADR-007 §4.4 already replaced ADR-005 §2.1's `spiffe://prometheus/agent/<name>`
identities with Istio's form, so that is not a new change. `credential-plane.md` and
`viewer-registry.md` still show the old form and should be updated when this is
accepted.

## 13. Open questions

| # | Question | Who decides |
| --- | --- | --- |
| Q-1 | Does the GovCloud deployment need FIPS-validated cryptography for the mesh? If so, which Istio build is used, and does it support everything here? It would also cover the backend's token signing and the datastores' TLS, which are outside this design. | GovCloud compliance owner (PPLT-151) |
| Q-2 | The trust domain (ADR-007 Q-6). | PPLT-348 owner |
| Q-3 | Which CNI enforces NetworkPolicy on EKS. | Chart and EKS owners |
| Q-4 | Does the egress gateway's per-agent policy (layer 3 of [section 6](#6-traffic-leaving-the-cluster)) ship in the first version, or do layers 1 and 2 go first? | Approver |
| Q-5 | When to revisit ambient mode. | After per-conversation agents are in use |

## 14. Rollout

Each step can merge on its own. Steps 1 to 4 don't depend on the registrar.

| Step | Work | Jira |
| --- | --- | --- |
| 1 | Spike on k3d: install Istio, put the #394 chart's workloads in the mesh, confirm the items marked "to be confirmed" here (proxy token with `automountServiceAccountToken: false`, native sidecars with the init containers, probe rewriting) and the EKS CNI. Record the Istio version. | PPLT-348 |
| 2 | Chart: ServiceAccounts, namespaces, Istio ingress, mesh membership in permissive mode. Identities are issued but nothing is enforced. | PPLT-352 |
| 3 | Backend: `AGENT_IDENTITY_SOURCE=istio` in the chart; the caller lookup reads the instance record. | PPLT-353 |
| 4 | Chart: strict mTLS, the authorization policies and NetworkPolicies of section 5. | PPLT-354 |
| 5 | Egress: `REGISTRY_ONLY`, the egress gateway, layers 1 and 2. | New |
| 6 | Gateway audit row per forwarded call. | New |
| 7 | Remove the shared Secret from agent instances. | PPLT-355 |
| 8 | Egress layer 3, if Q-4 says so. | New |

[adr-004]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/42041369
[adr-005]: https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/43319553
[pr-394]: https://github.com/idaholab/prometheus_core/pull/394
