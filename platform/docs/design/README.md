# Design documents

Technical designs for the Prometheus platform. These files are the source of truth;
where a design started on Confluence, the Confluence page now points here.

Diagrams are inline [mermaid](https://mermaid.js.org/) blocks, so edit them like any
other text.

| Document | Status | Summary |
| --- | --- | --- |
| [Durable Turns: Waiting Turns Survive Logout, Reload and Restart](durable-turns.md) | Design, not built | Turn state, awaited tasks and events keyed by user instead of login session, a durable turn runner that any backend worker resumes, and a frontend that rebuilds open turns from the server, so logout, reload and restarts don't lose a waiting turn. |
| [User Proof Chain: Passkey-Signed Approvals and Session-Bound Turns](user-proof-chain.md) | Design, not built | How the platform proves which user is behind an agent action and that they approved it: IdP MFA login, a passkey-certified session key for turns, and passkey- or IdP-signed approvals. |
| [ADR-006 Agent Settings: Declared in the Agent Card, Overridden per User](agent-settings.md) | Proposed, not built | Agents declare typed, grouped settings in their card; the platform generates the settings UI, stores per-user overrides, and serves effective values to agents over `/v1/agent-settings`, identified by mTLS when available. |
| [Orchestrator Task Plan: Draft, Approve, Track, Re-approve on Deviation](orchestrator-task-plan.md) | Partly built behind a flag (off) | For multi-step requests the orchestrator drafts a to-do list for approval, sees it on every step, tracks task statuses, and asks again when it adds, removes, skips, brings back or rewords a task; the loop stays dynamic. |
| [Hierarchical Orchestration: Sub-Orchestrators as Agents](hierarchical-orchestration.md) | Design, not built | An SDK orchestrator base class and config-driven domain sub-orchestrators that nest to any depth, with brief-based context passing, call-chain metadata, and routing of approvals and INPUT_REQUIRED across levels. |
| [Context Compaction for Agent Loops](context-compaction.md) | Design, not built | A stateless SDK utility that shrinks an LLM tool-calling transcript to a token budget (stubbed tool results, then one iterative summary), used by the client-agent through a compaction record that survives concurrent turns, and by specialist inner loops such as gmsh and build123d through a loop helper. |
| [DeepLynx User Credentials Without a Second Login](deeplynx-user-auth.md) | Design, not built | How the credential broker gets a per-user DeepLynx token from the Prometheus OIDC login: the same IdP (refresh for DeepLynx's audience), federated IdPs (token exchange), or unrelated IdPs (a one-time DeepLynx OAuth link). |
| [ADR-007 Platform JWT Architecture: Per-Agent Tokens and a Platform-Held Run Record](../adr/0007-design-platform-jwts.md) | Proposed, not built | Every platform JWT: agents get a 10-minute token minted for them alone (own audience, actor chain, narrowed scope) while the WST becomes a run record the platform keeps; authorization is decided live, not from token claims. Amends ADR-001. |
| [Agent Network Isolation: Istio mTLS, Per-Instance Identity and Static Policies](agent-network-isolation.md) | Proposed, not built | How Kubernetes workloads prove who they are and which may talk: Istio mTLS in strict mode, one identity per agent instance, agents that reach only the backend and their approved outside hosts, and what makes a call verifiable. Resolves ADR-005 D-1 and D-2. |
| [Agent Registration and On-Demand Instances](agent-registration.md) | Proposed, not built | How an agent becomes allowed to run and how instances start: admin-approved image digests with the card in the image's last layer, a registrar that starts shared, per-user and per-conversation instances in Kubernetes or Docker, and routing a call to the right instance. Replaces self-registration. |
