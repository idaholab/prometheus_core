# Architecture decision records

Numbered architecture decisions for the Prometheus platform. New ADRs go in this folder as `NNNN-verb-phrase.md` (for example `0007-design-platform-jwts.md`), continue the existing numbering, and use the header table of the ADRs below. Once an ADR is accepted, change it only by a dated amendment or a new ADR that supersedes it.

| ADR | Title | Where it lives |
| --- | --- | --- |
| ADR-001 | Identity and Access Management Architecture | [Confluence](https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/34866090) |
| ADR-002 | Data Management Architecture | [Confluence](https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/34866115) |
| ADR-003 | Agent-Scoped Credential Architecture | [Confluence](https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/34866140) |
| ADR-004 | Agent Registry and A2A Gateway | [Confluence](https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/42041369) |
| ADR-005 | Agent Workload Identity (mTLS) and Platform State Isolation | [Confluence](https://nstinl.atlassian-us-gov-mod.net/wiki/spaces/Prometheus/pages/43319553) |
| ADR-006 | Agent Settings: Declared in the Agent Card, Overridden per User | [`../design/agent-settings.md`](../design/agent-settings.md) |
| ADR-007 | Platform JWT Architecture: Per-Agent Tokens and a Platform-Held Run Record (proposed) | [`0007-design-platform-jwts.md`](0007-design-platform-jwts.md) |
| ADR-008 | Route Authorization: Declared Resource and Action Permissions per Route (proposed) | [`0008-enforce-route-permissions.md`](0008-enforce-route-permissions.md) |
